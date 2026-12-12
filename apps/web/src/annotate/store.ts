/**
 * State of one open image editor: the layer (with its undo history), selection, active
 * tool, crop draft and view. A vanilla Zustand store created per editor session, so tests
 * run it in Node and two editors never share state.
 *
 * Items are immutable: every change builds a new items array and goes through
 * `history.commit`. Items of unknown type are never touched, only carried along.
 */
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { Box, EditItem, EditLayer, Pt, RedactionSuggestion } from '@snapdoc/contracts';
import {
  applyPreset,
  clampCrop,
  defaultsForImage,
  DEFAULT_COLOR,
  getPreset,
  getTool,
  isDrawable,
  isFullCrop,
  outputWindow,
  presetDefaults,
  PRESET_LIST,
  type ToolDefaults,
} from '@snapdoc/annotate';
import {
  commit,
  createHistory,
  redo as redoHistory,
  undo as undoHistory,
  type CommitOptions,
  type History,
} from './history';
import { panBy, resolveView, zoomAt, type ResolvedView, type Size, type ViewState } from './view';

/** 'select' and 'crop' are modes of the editor; every other value is a registry tool type. */
export type ToolId = string;
export const SELECT = 'select';
export const CROP = 'crop';

export interface TextEditing {
  id: string;
  /** The item was created by this edit session: its creation and text merge into one undo step. */
  fresh: boolean;
}

/**
 * "Suggest redactions": server OCR results waiting for the user to accept or dismiss.
 *
 * This state is UI state only. Candidates (pending, dismissed or accepted) never enter the edit
 * layer: only accepting one adds an opaque mask item, and nothing else prints.
 */
export type RedactionState =
  | { status: 'idle' }
  | { status: 'scanning' }
  | {
      status: 'ready';
      /** Everything the server found; what is still pending is derived (pendingSuggestions). */
      suggestions: RedactionSuggestion[];
      found: number;
      /** Suggestion id -> the mask item made from it. Undo removes the item, so it shows again. */
      accepted?: Readonly<Record<string, string>>;
      dismissed?: readonly string[];
    }
  | { status: 'error'; message: string };

const NO_PENDING: RedactionSuggestion[] = [];

/**
 * Suggestions still waiting for the user: not dismissed, not accepted (or accepted, then the mask
 * was undone or deleted), and inside the crop, since a box outside it would mask nothing visible.
 */
export function pendingSuggestions(r: RedactionState, layer: EditLayer): RedactionSuggestion[] {
  if (r.status !== 'ready') return NO_PENDING;
  const ids = new Set(layer.items.map((i) => i.id));
  const dismissed = new Set(r.dismissed ?? []);
  const win = stageWindow(layer, false);
  return r.suggestions.filter((s) => {
    if (dismissed.has(s.id)) return false;
    const item = r.accepted?.[s.id];
    if (item !== undefined && ids.has(item)) return false;
    const b = s.box;
    return b.x < win.x + win.w && win.x < b.x + b.w && b.y < win.y + win.h && win.y < b.y + b.h;
  });
}

export interface EditorState {
  history: History;
  /** Style preset for new shapes (and the one last applied). */
  preset: string;
  redaction: RedactionState;
  selectedId: string | null;
  tool: ToolId;
  editing: TextEditing | null;
  /** Crop rectangle being adjusted in crop mode; null outside crop mode. */
  cropDraft: Box | null;
  /** Colour for new items; follows the last colour picked. */
  drawColor: string;
  view: ViewState;
  viewport: Size;

  select(id: string | null): void;
  setTool(tool: ToolId): void;
  addItem(item: EditItem, opts?: CommitOptions): void;
  updateItem(id: string, change: (item: EditItem) => EditItem, opts?: CommitOptions): void;
  removeItem(id: string): void;
  startTextEdit(id: string, fresh?: boolean): void;
  commitText(text: string): void;
  setCropDraft(box: Box): void;
  applyCrop(): void;
  resetCrop(): void;
  cancelCrop(): void;
  setDrawColor(color: string): void;
  /** Pick a preset: new shapes use it, and the selected item (if any) is restyled as one undo step. */
  applyPresetById(id: string): void;
  /** Add several items as ONE undo step (accept all suggestions). */
  addItems(items: EditItem[]): void;
  setRedaction(state: RedactionState): void;
  /**
   * Turn suggestions (one, a selection or all) into opaque mask items as ONE undo step, whatever
   * the count: a single history entry, so one Undo removes every mask and one Redo brings them back.
   */
  acceptSuggestions(ids: string[]): void;
  dismissSuggestion(id: string): void;
  undo(): void;
  redo(): void;
  replaceLayer(layer: EditLayer): void;
  setViewport(size: Size): void;
  zoomBy(factor: number, anchor?: Pt): void;
  zoomFit(): void;
  panBy(dx: number, dy: number): void;
}

export type EditorStore = StoreApi<EditorState>;

export function newId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID().slice(0, 8);
  return Math.random().toString(36).slice(2, 10);
}

/**
 * Items the editor cannot draw (type from a newer build, or fields that fail the schema).
 * A malformed blur still counts as drawable: it is shown solid (fail closed) and editable.
 */
export function preservedItemCount(layer: Pick<EditLayer, 'items'>): number {
  return layer.items.filter((item) => !isDrawable(item)).length;
}

/** The part of the image the stage shows: the crop window, or everything in crop mode. */
export function stageWindow(layer: EditLayer, cropMode: boolean): Box {
  const { width, height } = layer.source;
  return outputWindow(layer, width, height, !cropMode);
}

export function resolveStateView(s: Pick<EditorState, 'history' | 'tool' | 'view' | 'viewport'>): ResolvedView {
  return resolveView(s.viewport, stageWindow(s.history.present, s.tool === CROP), s.view);
}

export const DEFAULT_PRESET = PRESET_LIST[0]!.id;

/** Defaults for create(): the preset's scaled stroke and font size, in the current draw colour. */
export function creationDefaults(layer: EditLayer, color: string, presetId: string = DEFAULT_PRESET): ToolDefaults {
  const base = defaultsForImage(layer.source.width);
  const preset = getPreset(presetId);
  return { ...(preset ? presetDefaults(preset, base) : base), color };
}

/** An opaque mask item over a suggested box, built by the mask tool itself (whole-pixel box, flat fill). */
export function suggestionToMask(s: RedactionSuggestion, layer: EditLayer, id: string): EditItem | null {
  const mask = getTool('mask');
  if (!mask) return null;
  const { box } = s;
  return mask.create({
    id,
    from: { x: box.x, y: box.y },
    to: { x: box.x + box.w, y: box.y + box.h },
    defaults: defaultsForImage(layer.source.width),
  });
}

const FIT: ViewState = { zoom: null, origin: null };

export function createEditorStore(initial: EditLayer): EditorStore {
  return createStore<EditorState>((set, get) => {
    const layerOf = () => get().history.present;
    const commitLayer = (next: EditLayer, opts?: CommitOptions) =>
      set((s) => ({ history: commit(s.history, next, opts) }));
    /** Selection and text editing may point at items an undo just removed. */
    const settle = (s: EditorState): Partial<EditorState> => {
      const ids = new Set(s.history.present.items.map((i) => i.id));
      return {
        selectedId: s.selectedId && ids.has(s.selectedId) ? s.selectedId : null,
        editing: s.editing && ids.has(s.editing.id) ? s.editing : null,
      };
    };

    return {
      history: createHistory(initial),
      preset: DEFAULT_PRESET,
      redaction: { status: 'idle' },
      selectedId: null,
      tool: SELECT,
      editing: null,
      cropDraft: null,
      drawColor: DEFAULT_COLOR,
      view: FIT,
      viewport: { w: 0, h: 0 },

      select: (id) => set({ selectedId: id }),

      setTool(tool) {
        const s = get();
        if (tool === s.tool) return;
        const layer = layerOf();
        const { width, height } = layer.source;
        const enteringCrop = tool === CROP;
        const leavingCrop = s.tool === CROP;
        set({
          tool,
          selectedId: tool === SELECT ? s.selectedId : null,
          editing: null,
          cropDraft: enteringCrop ? (layer.crop ?? { x: 0, y: 0, w: width, h: height }) : null,
          // The visible window changes with crop mode, so start from "fit" again.
          view: enteringCrop || leavingCrop ? FIT : s.view,
        });
      },

      addItem(item, opts) {
        const layer = layerOf();
        commitLayer({ ...layer, items: [...layer.items, item] }, opts);
        set({ selectedId: item.id });
      },

      updateItem(id, change, opts) {
        const layer = layerOf();
        let changed = false;
        const items = layer.items.map((item) => {
          if (item.id !== id) return item;
          const next = change(item);
          if (next !== item) changed = true;
          return next;
        });
        if (changed) commitLayer({ ...layer, items }, opts);
      },

      removeItem(id) {
        const layer = layerOf();
        if (!layer.items.some((i) => i.id === id)) return;
        commitLayer({ ...layer, items: layer.items.filter((i) => i.id !== id) });
        set((s) => ({
          selectedId: s.selectedId === id ? null : s.selectedId,
          editing: s.editing?.id === id ? null : s.editing,
        }));
      },

      startTextEdit(id, fresh = false) {
        const item = layerOf().items.find((i) => i.id === id);
        if (item?.type === 'text') set({ editing: { id, fresh }, selectedId: id });
      },

      commitText(text) {
        const { editing } = get();
        if (!editing) return;
        const { id, fresh } = editing;
        // A just-created text merges creation and typing into one undo step.
        const opts: CommitOptions | undefined = fresh ? { coalesce: `create:${id}`, window: Infinity } : undefined;
        set({ editing: null });
        if (text.trim() === '') {
          const layer = layerOf();
          commitLayer({ ...layer, items: layer.items.filter((i) => i.id !== id) }, opts);
          set((s) => ({ selectedId: s.selectedId === id ? null : s.selectedId }));
          return;
        }
        get().updateItem(id, (item) => (item.text === text ? item : { ...item, text }), opts);
      },

      setCropDraft(box) {
        const { width, height } = layerOf().source;
        set({ cropDraft: clampCrop(box, width, height) });
      },

      applyCrop() {
        const { cropDraft } = get();
        const layer = layerOf();
        const { width, height } = layer.source;
        if (cropDraft) {
          const box = clampCrop(cropDraft, width, height);
          commitLayer({ ...layer, crop: isFullCrop(box, width, height) ? null : box });
        }
        get().setTool(SELECT);
      },

      resetCrop() {
        const layer = layerOf();
        const { width, height } = layer.source;
        commitLayer({ ...layer, crop: null });
        set({ cropDraft: { x: 0, y: 0, w: width, h: height } });
      },

      cancelCrop: () => get().setTool(SELECT),

      setDrawColor: (drawColor) => set({ drawColor }),

      applyPresetById(id) {
        const preset = getPreset(id);
        if (!preset) return;
        set({ preset: id, drawColor: preset.color });
        const { selectedId } = get();
        if (selectedId) {
          const base = defaultsForImage(layerOf().source.width);
          get().updateItem(selectedId, (item) => applyPreset(item, preset, base));
        }
      },

      addItems(items) {
        if (items.length === 0) return;
        const layer = layerOf();
        commitLayer({ ...layer, items: [...layer.items, ...items] });
        set({ selectedId: items.length === 1 ? items[0]!.id : null });
      },

      setRedaction: (redaction) => set({ redaction }),

      acceptSuggestions(ids) {
        const r = get().redaction;
        if (r.status !== 'ready') return;
        const wanted = new Set(ids);
        const layer = layerOf();
        const accepted: Record<string, string> = { ...r.accepted };
        const items: EditItem[] = [];
        for (const s of pendingSuggestions(r, layer)) {
          if (!wanted.has(s.id)) continue;
          const item = suggestionToMask(s, layer, newId());
          if (!item) continue;
          items.push(item);
          accepted[s.id] = item.id;
        }
        if (get().tool !== SELECT) get().setTool(SELECT);
        get().addItems(items);
        set({ redaction: { ...r, accepted } });
      },

      dismissSuggestion(id) {
        const r = get().redaction;
        if (r.status !== 'ready') return;
        set({ redaction: { ...r, dismissed: [...(r.dismissed ?? []), id] } });
      },

      undo: () =>
        set((s) => {
          const history = undoHistory(s.history);
          return { history, ...settle({ ...s, history }) };
        }),
      redo: () =>
        set((s) => {
          const history = redoHistory(s.history);
          return { history, ...settle({ ...s, history }) };
        }),

      replaceLayer: (layer) =>
        set({ history: createHistory(layer), selectedId: null, editing: null, cropDraft: null, tool: SELECT, view: FIT }),

      setViewport: (viewport) => set({ viewport }),

      zoomBy(factor, anchor) {
        const s = get();
        const win = stageWindow(s.history.present, s.tool === CROP);
        const current = resolveStateView(s);
        const at = anchor ?? { x: s.viewport.w / 2, y: s.viewport.h / 2 };
        set({ view: zoomAt(current, current.scale * factor, at, s.viewport, win) });
      },

      zoomFit: () => set({ view: FIT }),

      panBy(dx, dy) {
        const s = get();
        if (s.view.zoom === null) return;
        const win = stageWindow(s.history.present, s.tool === CROP);
        set({ view: panBy(resolveStateView(s), dx, dy, s.viewport, win) });
      },
    };
  });
}

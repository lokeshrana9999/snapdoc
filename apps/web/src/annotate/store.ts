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
import { createDragPreview, type DragPreview } from './dragPreview';
import { panBy, resolveView, zoomAt, type ResolvedView, type Size, type ViewState } from './view';

/** One zoom or pan step; a burst of them is applied in order as ONE store update (applyViewOps). */
export type ViewOp =
  | { kind: 'zoom'; factor: number; anchor?: Pt }
  | { kind: 'pan'; dx: number; dy: number };

const sameViewState = (a: ViewState, b: ViewState): boolean =>
  a.zoom === b.zoom && a.origin?.x === b.origin?.x && a.origin?.y === b.origin?.y;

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
  // The stage and the inspector both ask on every layer change: answer from the last result
  // while the inputs are the very same objects (the result is a fresh array only when they change).
  const memo = pendingMemo;
  if (memo && memo.r === r && memo.items === layer.items && memo.crop === layer.crop && memo.source === layer.source) {
    return memo.result;
  }
  const ids = new Set(layer.items.map((i) => i.id));
  const dismissed = new Set(r.dismissed ?? []);
  const win = stageWindow(layer, false);
  const result = r.suggestions.filter((s) => {
    if (dismissed.has(s.id)) return false;
    const item = r.accepted?.[s.id];
    if (item !== undefined && ids.has(item)) return false;
    const b = s.box;
    return b.x < win.x + win.w && win.x < b.x + b.w && b.y < win.y + win.h && win.y < b.y + b.h;
  });
  pendingMemo = { r, items: layer.items, crop: layer.crop, source: layer.source, result };
  return result;
}

let pendingMemo: {
  r: RedactionState;
  items: EditLayer['items'];
  crop: EditLayer['crop'];
  source: EditLayer['source'];
  result: RedactionSuggestion[];
} | null = null;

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
  /**
   * Slider drag preview. The object never changes, so nothing subscribed to the store hears about
   * a preview; the control commits once at the end of the drag (see dragPreview.ts).
   */
  preview: DragPreview;

  select(id: string | null): void;
  setTool(tool: ToolId): void;
  addItem(item: EditItem, opts?: CommitOptions): void;
  /**
   * The end of a draw gesture as ONE update: add the item and select it; back to Select unless
   * `keepTool` (Shift); a text item opens its editor, merged with its creation into one undo step.
   */
  createItem(item: EditItem, opts: { keepTool: boolean }): void;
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
  /** A burst of zoom/pan steps, applied in order and published once (and not at all if the view ends up where it was). */
  applyViewOps(ops: readonly ViewOp[]): void;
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
  // Every store notification (pan, zoom, selection) asks for this: count each items array once.
  const hit = preservedCounts.get(layer.items);
  if (hit !== undefined) return hit;
  const count = layer.items.filter((item) => !isDrawable(item)).length;
  preservedCounts.set(layer.items, count);
  return count;
}
const preservedCounts = new WeakMap<readonly EditItem[], number>();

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

/** The tool, crop draft and view that go with switching to `tool` (what setTool sets). */
function toolPatch(s: EditorState, layer: EditLayer, tool: ToolId): Partial<EditorState> {
  const { width, height } = layer.source;
  const enteringCrop = tool === CROP;
  const leavingCrop = s.tool === CROP;
  return {
    tool,
    selectedId: tool === SELECT ? s.selectedId : null,
    editing: null,
    cropDraft: enteringCrop ? (layer.crop ?? { x: 0, y: 0, w: width, h: height }) : null,
    // The visible window changes with crop mode, so start from "fit" again.
    view: enteringCrop || leavingCrop ? FIT : s.view,
  };
}

export function createEditorStore(initial: EditLayer): EditorStore {
  return createStore<EditorState>((set, get) => {
    const layerOf = () => get().history.present;
    /** A history after committing `next`, for use inside one `set` together with the rest of an action. */
    const committed = (s: EditorState, next: EditLayer, opts?: CommitOptions): History => commit(s.history, next, opts);
    const commitLayer = (next: EditLayer, opts?: CommitOptions) =>
      set((s) => {
        const history = committed(s, next, opts);
        return history === s.history ? s : { history };
      });
    /** Selection and text editing may point at items an undo just removed. */
    const settle = (s: EditorState): Partial<EditorState> => {
      const ids = new Set(s.history.present.items.map((i) => i.id));
      return {
        selectedId: s.selectedId && ids.has(s.selectedId) ? s.selectedId : null,
        editing: s.editing && ids.has(s.editing.id) ? s.editing : null,
      };
    };
    /** A slider drag still waiting for its commit lands first, so what happens next acts on the finished value. */
    const flushPreview = () => get().preview.flush();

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
      preview: createDragPreview(),

      select(id) {
        if (id !== get().selectedId) flushPreview();
        set((s) => (s.selectedId === id ? s : { selectedId: id }));
      },

      setTool(tool) {
        if (tool === get().tool) return;
        flushPreview();
        const s = get();
        set(toolPatch(s, layerOf(), tool));
      },

      addItem(item, opts) {
        set((s) => {
          const layer = s.history.present;
          return { history: committed(s, { ...layer, items: [...layer.items, item] }, opts), selectedId: item.id };
        });
      },

      createItem(item, { keepTool }) {
        const isText = item.type === 'text';
        // Text is created and typed as one undo step: the textarea opens right away.
        const opts: CommitOptions | undefined = isText ? { coalesce: `create:${item.id}`, window: Infinity } : undefined;
        flushPreview();
        set((s) => {
          const layer = s.history.present;
          const next: Partial<EditorState> = {
            history: committed(s, { ...layer, items: [...layer.items, item] }, opts),
            selectedId: item.id,
          };
          // Shift keeps the tool for the next shape; otherwise back to Select.
          if (!keepTool && s.tool !== SELECT) Object.assign(next, toolPatch(s, layer, SELECT), { selectedId: item.id });
          if (isText) next.editing = { id: item.id, fresh: true };
          return next;
        });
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
        if (!layerOf().items.some((i) => i.id === id)) return;
        set((s) => {
          const layer = s.history.present;
          return {
            history: committed(s, { ...layer, items: layer.items.filter((i) => i.id !== id) }),
            selectedId: s.selectedId === id ? null : s.selectedId,
            editing: s.editing?.id === id ? null : s.editing,
          };
        });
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
        if (text.trim() === '') {
          set((s) => {
            const layer = s.history.present;
            return {
              editing: null,
              history: committed(s, { ...layer, items: layer.items.filter((i) => i.id !== id) }, opts),
              selectedId: s.selectedId === id ? null : s.selectedId,
            };
          });
          return;
        }
        set({ editing: null });
        get().updateItem(id, (item) => (item.text === text ? item : { ...item, text }), opts);
      },

      setCropDraft(box) {
        const { width, height } = layerOf().source;
        set({ cropDraft: clampCrop(box, width, height) });
      },

      applyCrop() {
        set((s) => {
          const layer = s.history.present;
          const { width, height } = layer.source;
          let history = s.history;
          if (s.cropDraft) {
            const box = clampCrop(s.cropDraft, width, height);
            history = committed(s, { ...layer, crop: isFullCrop(box, width, height) ? null : box });
          }
          // Back to Select (leaving crop mode restarts the view from "fit").
          const patch = s.tool === SELECT ? {} : toolPatch(s, layer, SELECT);
          return history === s.history && s.tool === SELECT ? s : { history, ...patch };
        });
      },

      resetCrop() {
        set((s) => {
          const layer = s.history.present;
          const { width, height } = layer.source;
          return { history: committed(s, { ...layer, crop: null }), cropDraft: { x: 0, y: 0, w: width, h: height } };
        });
      },

      cancelCrop: () => get().setTool(SELECT),

      setDrawColor: (drawColor) => set((s) => (s.drawColor === drawColor ? s : { drawColor })),

      applyPresetById(id) {
        const preset = getPreset(id);
        if (!preset) return;
        set((s) => {
          const layer = s.history.present;
          const next: Partial<EditorState> = { preset: id, drawColor: preset.color };
          if (s.selectedId) {
            const base = defaultsForImage(layer.source.width);
            let changed = false;
            const items = layer.items.map((item) => {
              if (item.id !== s.selectedId) return item;
              const restyled = applyPreset(item, preset, base);
              if (restyled !== item) changed = true;
              return restyled;
            });
            if (changed) next.history = committed(s, { ...layer, items });
          }
          return next;
        });
      },

      addItems(items) {
        if (items.length === 0) return;
        set((s) => {
          const layer = s.history.present;
          return {
            history: committed(s, { ...layer, items: [...layer.items, ...items] }),
            selectedId: items.length === 1 ? items[0]!.id : null,
          };
        });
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
        // One update: back to Select, the masks as one undo step, and the suggestions marked accepted.
        set((s) => {
          const patch: Partial<EditorState> = { redaction: { ...r, accepted } };
          if (s.tool !== SELECT) Object.assign(patch, toolPatch(s, s.history.present, SELECT));
          if (items.length > 0) {
            const current = s.history.present;
            patch.history = committed(s, { ...current, items: [...current.items, ...items] });
            patch.selectedId = items.length === 1 ? items[0]!.id : null;
          }
          return patch;
        });
      },

      dismissSuggestion(id) {
        const r = get().redaction;
        if (r.status !== 'ready') return;
        set({ redaction: { ...r, dismissed: [...(r.dismissed ?? []), id] } });
      },

      undo() {
        flushPreview();
        set((s) => {
          const history = undoHistory(s.history);
          return history === s.history ? s : { history, ...settle({ ...s, history }) };
        });
      },
      redo() {
        flushPreview();
        set((s) => {
          const history = redoHistory(s.history);
          return history === s.history ? s : { history, ...settle({ ...s, history }) };
        });
      },

      replaceLayer(layer) {
        get().preview.cancel();
        set({ history: createHistory(layer), selectedId: null, editing: null, cropDraft: null, tool: SELECT, view: FIT });
      },

      setViewport: (viewport) => set((s) => (s.viewport.w === viewport.w && s.viewport.h === viewport.h ? s : { viewport })),

      zoomBy: (factor, anchor) => get().applyViewOps([{ kind: 'zoom', factor, anchor }]),

      zoomFit: () => set((s) => (s.view.zoom === null ? s : { view: FIT })),

      panBy: (dx, dy) => get().applyViewOps([{ kind: 'pan', dx, dy }]),

      applyViewOps(ops) {
        const s = get();
        const win = stageWindow(s.history.present, s.tool === CROP);
        let view = s.view;
        for (const op of ops) {
          if (op.kind === 'pan') {
            if (view.zoom === null) continue; // fit mode has nothing to pan
            view = panBy(resolveView(s.viewport, win, view), op.dx, op.dy, s.viewport, win);
          } else {
            const current = resolveView(s.viewport, win, view);
            const at = op.anchor ?? { x: s.viewport.w / 2, y: s.viewport.h / 2 };
            view = zoomAt(current, current.scale * op.factor, at, s.viewport, win);
          }
        }
        // Zooming past the limits or panning against an edge leaves the view where it was: no update.
        if (!sameViewState(view, s.view)) set({ view });
      },
    };
  });
}

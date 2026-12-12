/**
 * The editor-side AI extension: one decoration plugin plus the Ctrl+J shortcut.
 *
 * The plugin holds the range of the selection an AI run is working on (or a staged suggestion
 * for), draws `ai-suggestion-range` over it, and watches for document changes. Any change that
 * is not the plugin's own acceptance clears the range and reports it as stale to the handler
 * registered for that view. The decoration lives in plugin state only: never in JSON, the
 * clipboard, the draft or an export.
 */
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export interface SuggestionRange {
  runId: string;
  from: number;
  to: number;
}

export interface SuggestionState {
  range: SuggestionRange | null;
  /** The range a foreign document change invalidated; sticky until the next set / clear / accept. */
  stale: SuggestionRange | null;
}

export type SuggestionMeta =
  | { type: 'set'; runId: string; from: number; to: number }
  | { type: 'clear' }
  /** The plugin's own accepted replacement: the doc changes, nothing is stale. */
  | { type: 'accept' };

export const aiSuggestionKey = new PluginKey<SuggestionState>('aiSuggestion');

const EMPTY: SuggestionState = { range: null, stale: null };

const staleHandlers = new WeakMap<object, (runId: string) => void>();
const menuOpeners = new WeakMap<Editor, () => boolean>();

/** Called when a document change retires the outstanding run or suggestion. Returns an unsubscribe. */
export function onSuggestionStale(view: object, handler: (runId: string) => void): () => void {
  staleHandlers.set(view, handler);
  return () => {
    if (staleHandlers.get(view) === handler) staleHandlers.delete(view);
  };
}

/** The AI menu registers how Ctrl+J opens it; the opener returns false when it did nothing. */
export function registerAiMenuOpener(editor: Editor, open: () => boolean): () => void {
  menuOpeners.set(editor, open);
  return () => {
    if (menuOpeners.get(editor) === open) menuOpeners.delete(editor);
  };
}

export function setSuggestion(runId: string, from: number, to: number): SuggestionMeta {
  return { type: 'set', runId, from, to };
}

/** Pure state transition (exported for tests). */
export function applySuggestion(tr: Transaction, value: SuggestionState): SuggestionState {
  const meta = tr.getMeta(aiSuggestionKey) as SuggestionMeta | undefined;
  if (meta?.type === 'set') return { range: { runId: meta.runId, from: meta.from, to: meta.to }, stale: null };
  if (meta?.type === 'clear') return EMPTY;
  if (meta?.type === 'accept') return EMPTY;
  if (tr.docChanged && value.range) return { range: null, stale: value.range };
  // `stale` is sticky: it stays until the next set / clear / accept. A plugin-appended transaction
  // (autolink, table fixes) in the same dispatch must not wipe it before the view sees it.
  return value;
}

/** Anything with the editor state: a real `EditorView`, or a stand-in in tests. */
export interface StateHolder {
  readonly state: EditorState;
}

/**
 * Called after every state update: tells the registered handler when a document change retired the
 * range. Compares the state before the whole dispatch (appended transactions included) with after.
 */
export function reportStale(view: StateHolder, prevState: EditorState): void {
  const before = aiSuggestionKey.getState(prevState);
  const after = aiSuggestionKey.getState(view.state);
  if (after?.stale && after.stale !== before?.stale) staleHandlers.get(view)?.(after.stale.runId);
}

/**
 * The highlight for a range, built once per (range object, document). `applySuggestion` returns
 * the same range object until it is set, cleared or retired, so selection-only transactions get
 * the identical set back and ProseMirror redraws nothing.
 */
const decorationCache = new WeakMap<SuggestionRange, { doc: EditorState['doc']; set: DecorationSet | null }>();

export function suggestionDecorations(state: EditorState): DecorationSet | null {
  const range = aiSuggestionKey.getState(state)?.range;
  if (!range) return null;
  const cached = decorationCache.get(range);
  if (cached && cached.doc === state.doc) return cached.set;
  let set: DecorationSet | null = null;
  if (range.from >= 0 && range.from <= range.to && range.to <= state.doc.content.size) {
    const decoration = range.from < range.to
      ? Decoration.inline(range.from, range.to, { class: 'ai-suggestion-range' })
      : Decoration.widget(range.from, (view) => {
          const tick = view.dom.ownerDocument.createElement('span');
          tick.className = 'ai-suggestion-tick';
          tick.setAttribute('aria-hidden', 'true');
          return tick;
        }, { key: range.runId, side: -1 });
    set = DecorationSet.create(state.doc, [decoration]);
  }
  decorationCache.set(range, { doc: state.doc, set });
  return set;
}

export function createSuggestionPlugin(): Plugin<SuggestionState> {
  return new Plugin<SuggestionState>({
    key: aiSuggestionKey,
    state: {
      init: () => EMPTY,
      apply: (tr, value) => applySuggestion(tr, value),
    },
    props: {
      decorations: suggestionDecorations,
    },
    view: () => ({
      update: (view, prevState) => reportStale(view, prevState),
    }),
  });
}

export const AiSuggestion = Extension.create({
  name: 'aiSuggestion',

  addKeyboardShortcuts() {
    return {
      'Mod-j': () => menuOpeners.get(this.editor)?.() ?? false,
    };
  },

  addProseMirrorPlugins() {
    return [createSuggestionPlugin()];
  },
});

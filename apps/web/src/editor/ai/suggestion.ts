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
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';

export interface SuggestionRange {
  runId: string;
  from: number;
  to: number;
}

export interface SuggestionState {
  range: SuggestionRange | null;
  /** One-shot: the range that a foreign document change just invalidated. */
  stale: SuggestionRange | null;
}

export type SuggestionMeta =
  | { type: 'set'; runId: string; from: number; to: number }
  | { type: 'clear' }
  /** The plugin's own accepted replacement: the doc changes, nothing is stale. */
  | { type: 'accept' };

export const aiSuggestionKey = new PluginKey<SuggestionState>('aiSuggestion');

const EMPTY: SuggestionState = { range: null, stale: null };

const staleHandlers = new WeakMap<EditorView, (runId: string) => void>();
const menuOpeners = new WeakMap<Editor, () => boolean>();

/** Called when a document change retires the outstanding run or suggestion. Returns an unsubscribe. */
export function onSuggestionStale(view: EditorView, handler: (runId: string) => void): () => void {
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
  return value.stale ? EMPTY : value;
}

export function createSuggestionPlugin(): Plugin<SuggestionState> {
  return new Plugin<SuggestionState>({
    key: aiSuggestionKey,
    state: {
      init: () => EMPTY,
      apply: (tr, value) => applySuggestion(tr, value),
    },
    props: {
      decorations(state) {
        const range = aiSuggestionKey.getState(state)?.range;
        if (!range || range.from >= range.to || range.to > state.doc.content.size) return null;
        return DecorationSet.create(state.doc, [Decoration.inline(range.from, range.to, { class: 'ai-suggestion-range' })]);
      },
    },
    view: () => ({
      update(view, prevState) {
        const before = aiSuggestionKey.getState(prevState);
        const after = aiSuggestionKey.getState(view.state);
        if (after?.stale && after.stale !== before?.stale) staleHandlers.get(view)?.(after.stale.runId);
      },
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

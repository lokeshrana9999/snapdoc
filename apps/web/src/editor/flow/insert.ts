/**
 * The line a new process map will take. Choosing `/flow` empties the line and drops a placeholder
 * widget on it, the way `imageInsert.ts` marks an upload: the widget is mapped through every
 * transaction, so typing elsewhere while the chooser is open never moves the target. The
 * placeholder is also the chooser's open state: it shows while the chooser does. Editor-only; no
 * document bytes depend on it.
 */
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { insertFlowBlock, type CommitTarget } from './commit';
import type { CommitResult } from './types';

export const flowPlaceholderKey = new PluginKey<DecorationSet>('flowPlaceholder');

type Meta = { add: number } | { remove: true };

export const PLACEHOLDER_TEXT = 'New process map…';
export const MSG_LINE_GONE = 'The line for the map is gone. Nothing was inserted.';

/** Built lazily by ProseMirror when it draws the widget, so adding one needs no DOM. */
function placeholderDom(): HTMLElement {
  const el = document.createElement('span');
  el.className = 'flow-placeholder';
  el.setAttribute('data-flow-placeholder', '');
  el.contentEditable = 'false';
  el.textContent = PLACEHOLDER_TEXT;
  return el;
}

/** The plugin alone, so tests can run it on a plain EditorState. */
export function createFlowPlaceholderPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: flowPlaceholderKey,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, previous) {
        const meta = tr.getMeta(flowPlaceholderKey) as Meta | undefined;
        if (meta && 'remove' in meta) return DecorationSet.empty;
        if (meta && 'add' in meta) {
          // One placeholder at a time: a second `/flow` replaces the first.
          const pos = Math.max(0, Math.min(meta.add, tr.doc.content.size));
          return DecorationSet.create(tr.doc, [Decoration.widget(pos, placeholderDom, { key: 'flow-placeholder', side: 1, ignoreSelection: true })]);
        }
        // Nothing to move: the same set, so unrelated transactions remap and redraw nothing.
        return tr.docChanged ? previous.map(tr.mapping, tr.doc) : previous;
      },
    },
    props: { decorations: (state) => flowPlaceholderKey.getState(state) },
  });
}

export const FlowPlaceholder = Extension.create({
  name: 'flowPlaceholder',
  addProseMirrorPlugins: () => [createFlowPlaceholderPlugin()],
});

/** Where the placeholder is now (mapped through everything since it was added), or null. */
export function flowPlaceholderPos(state: EditorState): number | null {
  return flowPlaceholderKey.getState(state)?.find()[0]?.from ?? null;
}

/** A transaction that marks `pos` (a position inside the emptied paragraph) as the map's line. */
export const addFlowPlaceholder = (state: EditorState, pos: number): Transaction => state.tr.setMeta(flowPlaceholderKey, { add: pos } satisfies Meta);

export const removeFlowPlaceholder = (state: EditorState): Transaction => state.tr.setMeta(flowPlaceholderKey, { remove: true } satisfies Meta);

/**
 * Insert a map with `source` on the placeholder's line, as one undo step. Refuses (with a
 * message, nothing changed) when there is no placeholder or its line is no longer an empty root
 * paragraph. On success the placeholder is gone (it sat inside the replaced paragraph).
 */
export function insertAtPlaceholder(view: CommitTarget, source: string): CommitResult {
  const pos = flowPlaceholderPos(view.state);
  if (pos === null) return { ok: false, message: MSG_LINE_GONE };
  const result = insertFlowBlock(view, pos, source);
  if (result.ok && flowPlaceholderPos(view.state) !== null) view.dispatch(removeFlowPlaceholder(view.state));
  return result;
}

/** Drop the placeholder and change nothing else. Returns where it was, so the caller can put the caret back. */
export function cancelPlaceholder(view: CommitTarget): number | null {
  const pos = flowPlaceholderPos(view.state);
  if (pos !== null) view.dispatch(removeFlowPlaceholder(view.state));
  return pos;
}

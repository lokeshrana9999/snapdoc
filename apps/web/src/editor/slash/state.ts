/**
 * The slash menu's state, as a ProseMirror plugin state with no DOM: where the `/` was typed,
 * what follows it (the query) and which row is highlighted. Editor-only; nothing here enters the
 * document. The menu opens only from typed input (`openSlash`), and closes as soon as the caret
 * leaves the `/query` run, the run gains whitespace, or Esc is pressed.
 */
import { PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';

export interface SlashState {
  /** Position of the `/` character. */
  from: number;
  /** Text typed after the `/`. */
  query: string;
  /** Highlighted row in the filtered list. */
  index: number;
}

export type SlashMeta = { open: number } | { close: true } | { index: number };

export const slashKey = new PluginKey<SlashState | null>('slashMenu');

/** Longest query the menu follows; past this it is just text with a slash in it. */
export const MAX_QUERY = 24;

/**
 * Whether typing `/` at `pos` should open the menu: inside a text block that is not code, at its
 * start or after whitespace (so `and/or` and URLs never open it).
 */
export function canOpenAt(state: EditorState, pos: number): boolean {
  const $pos = state.doc.resolve(pos);
  const parent = $pos.parent;
  if (!parent.isTextblock || parent.type.spec.code) return false;
  if ($pos.parentOffset === 0) return true;
  const before = state.doc.textBetween(pos - 1, pos, undefined, '￼');
  return /\s/.test(before);
}

export function applySlash(tr: Transaction, value: SlashState | null, next: EditorState): SlashState | null {
  const meta = tr.getMeta(slashKey) as SlashMeta | undefined;
  if (meta && 'open' in meta) return { from: meta.open, query: '', index: 0 };
  if (meta && 'close' in meta) return null;
  if (!value) return null;
  // Nothing the state is derived from changed (a plugin's metadata, stored marks, an appended
  // no-op): the same state, with no position resolved and no text read.
  if (!tr.docChanged && !tr.selectionSet) {
    if (meta && 'index' in meta && meta.index !== value.index) return { ...value, index: meta.index };
    return value;
  }
  const from = tr.mapping.map(value.from);
  const { selection } = next;
  if (!selection.empty) return null;
  const head = selection.head;
  if (head <= from || head > from + 1 + MAX_QUERY) return null;
  const $from = next.doc.resolve(from);
  if (!$from.sameParent(next.doc.resolve(head))) return null;
  const text = next.doc.textBetween(from, head, undefined, '￼');
  if (!text.startsWith('/') || /\s|￼/.test(text.slice(1))) return null;
  const query = text.slice(1);
  const index = meta && 'index' in meta ? meta.index : query === value.query ? value.index : 0;
  return { from, query, index };
}

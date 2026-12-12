/**
 * The only way a flow block's source changes from the editor: one history-isolated transaction
 * per committed action. Resolves `getPos` at commit time and refuses when the node there is not
 * the flow block the action started from (the document moved on underneath).
 */
import type { Node as PMNode } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { CommitResult } from './types';

export interface CommitTarget {
  readonly state: EditorState;
  dispatch(tr: Transaction): void;
}

export const MSG_MOVED = 'The map changed elsewhere. Your edit was not applied.';

/** The flow node at `pos`, or null. */
export function flowNodeAt(state: EditorState, pos: number | undefined): PMNode | null {
  if (pos === undefined || pos < 0 || pos > state.doc.content.size) return null;
  const node = state.doc.nodeAt(pos);
  return node?.type.name === 'flow' ? node : null;
}

/**
 * Replace the source of the flow block at `getPos()` with `next`, only if it still reads
 * `expected`. Two dispatches, like the AI text replacement: the change with `closeHistory` (so it
 * never merges into earlier typing) and an empty closing transaction (so typing right after it
 * starts its own undo group). A no-op change dispatches nothing.
 */
export function commitFlowSource(
  view: CommitTarget,
  getPos: () => number | undefined,
  expected: string,
  next: string,
): CommitResult {
  const pos = getPos();
  const node = flowNodeAt(view.state, pos);
  if (!node || pos === undefined || node.attrs.source !== expected) return { ok: false, message: MSG_MOVED };
  if (next === expected) return { ok: true };
  const tr = view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, source: next });
  tr.setMeta('flowCommit', true);
  view.dispatch(closeHistory(tr));
  view.dispatch(closeHistory(view.state.tr).setMeta('addToHistory', false));
  return { ok: true };
}

/**
 * Insert a new flow block replacing the empty root paragraph at `pos` (the slash placeholder's
 * line), as one undo step. Refuses when that position no longer holds an empty root paragraph.
 */
export function insertFlowBlock(view: CommitTarget, pos: number, source: string): CommitResult {
  const { state } = view;
  const $pos = pos >= 0 && pos <= state.doc.content.size ? state.doc.resolve(pos) : null;
  const para = $pos && $pos.depth === 1 ? $pos.parent : null;
  if (!$pos || !para || para.type.name !== 'paragraph' || para.content.size !== 0) {
    return { ok: false, message: 'The line for the map is gone. Nothing was inserted.' };
  }
  const flowType = state.schema.nodes.flow;
  if (!flowType) return { ok: false, message: 'This editor cannot hold process maps.' };
  const start = $pos.before(1);
  const tr = state.tr.replaceWith(start, start + para.nodeSize, flowType.create({ source }));
  tr.setMeta('flowCommit', true);
  view.dispatch(closeHistory(tr));
  view.dispatch(closeHistory(view.state.tr).setMeta('addToHistory', false));
  return { ok: true };
}

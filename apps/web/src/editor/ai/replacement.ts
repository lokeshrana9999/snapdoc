/**
 * Turns a model answer into a validated, ready-to-dispatch ProseMirror replacement, and applies
 * it as one undo step (plans/ai-inline-plan.md, sections 2 and 3).
 *
 * The model supplies text only. Positions, marks, node types and attributes all come from the
 * captured selection and the installed schema. Answers become literal text nodes: nothing is
 * ever parsed as HTML or markdown on the way in.
 *
 * `prepareReplacement` is pure and builds nothing that touches the editor. `applyReplacement`
 * is the only function here that dispatches, and it refuses when the document is no longer the
 * one the selection was captured from.
 */
import { AI_MAX_OUTPUT_CHARS, AI_NO_CHANGE, AI_STEPS_MAX, AI_STEPS_MIN, AI_STEP_MAX_CHARS } from '@snapdoc/contracts';
import { markdownToPM, pmToMarkdown, type PMDoc } from '@snapdoc/markdown';
import { closeHistory } from '@tiptap/pm/history';
import { Fragment, Node as PMNode, Slice, type Schema } from '@tiptap/pm/model';
import { Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { Captured } from './selection';
import { aiSuggestionKey, type SuggestionMeta } from './suggestion';

export const MSG_UNSAFE = 'This suggestion could not be safely applied.';
export const MSG_STALE = 'The document changed. Select the text again.';

export type Prepared =
  | { kind: 'inline'; from: number; to: number; node: PMNode; formatted?: Fragment; previewText: string }
  | { kind: 'ordered_list'; from: number; to: number; node: PMNode; steps: readonly string[] };

export type PrepareResult = Prepared | { invalid: string } | { unchanged: true };

const invalid = (): { invalid: string } => ({ invalid: MSG_UNSAFE });

/** Any C0/C1 control character, tab included, plus the Unicode line and paragraph separators. */
const CONTROL = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;
const LINE_BREAK = /\r\n|\n|\r|\u2028|\u2029/;
/** A leading bullet or "1." / "1)" marker, a heading hash or a quote marker. */
const STEP_STRUCTURE = /^(?:[-*+\u2022](?:\s|$)|\d+[.)](?:\s|$)|#{1,6}(?:\s|$)|>(?:\s|$))/;
const HTML_LIKE = /<[A-Za-z/!?]/;
const FENCE = /```|~~~/;

/** Whole-document round-trip checks above this size fall back to a window of blocks. */
const WHOLE_DOC_LIMIT = 200_000;
const WINDOW_BLOCKS = 3;

// ------------------------------------------------------------------ inline

/** Only the exact captured sequence may supply marks. Everything else is literal text. */
function markedReply(schema: Schema, captured: Captured, answer: string) {
  const nodes: PMNode[] = [];
  function plain(value: string) {
    if (/[⟪⟫]/.test(value)) throw new Error('Unexpected formatting marker');
    if (value) nodes.push(schema.text(value));
  }
  plain(captured.leading);
  let start = 0;
  for (const [index, span] of (captured.spans ?? []).entries()) {
    const id = 'm' + (index + 1);
    const open = '⟪' + id + '⟫';
    const close = '⟪/' + id + '⟫';
    const at = answer.indexOf(open, start);
    const end = answer.indexOf(close, at + open.length);
    if (at < 0 || end < 0) throw new Error('Missing formatting marker');
    plain(answer.slice(start, at));
    const value = answer.slice(at + open.length, end);
    if (!value.trim() || /[⟪⟫]/.test(value)) throw new Error('Invalid formatted range');
    nodes.push(schema.text(value, span.marks));
    start = end + close.length;
  }
  plain(answer.slice(start) + captured.trailing);
  return Fragment.fromArray(nodes);
}

function prepareInline(state: EditorState, captured: Captured, answer: string): PrepareResult {
  const raw = answer.trim();
  if (raw === AI_NO_CHANGE) return { unchanged: true };
  if (raw.length > AI_MAX_OUTPUT_CHARS || CONTROL.test(raw)) return invalid();
  let formatted: Fragment | undefined;
  try {
    if (captured.encoded) formatted = markedReply(state.schema, captured, raw);
    else if (/[⟪⟫]/.test(raw)) return invalid();
  } catch {
    return invalid();
  }
  const text = formatted ? formatted.textBetween(0, formatted.size).trim() : raw;
  if (text.length === 0) return invalid();
  if (captured.feature === 'shorten' && text.length >= captured.text.length) return { unchanged: true };
  if (text === captured.text) return { unchanged: true };
  if (text.length > AI_MAX_OUTPUT_CHARS) return invalid();
  if (CONTROL.test(text) || LINE_BREAK.test(text)) return invalid();
  if (FENCE.test(text)) return invalid();
  // A bullet, number, heading hash or quote marker the original did not start with is the model
  // formatting a block, not editing a phrase.
  if (STEP_STRUCTURE.test(text) && !STEP_STRUCTURE.test(captured.text)) return invalid();

  const { schema } = state;
  const { doc } = captured;
  try {
    const node = schema.text(captured.leading + text + captured.trailing, captured.marks);
    const $from = doc.resolve(captured.from);
    const $to = doc.resolve(captured.to);
    if (!$from.sameParent($to) || !$from.parent.canReplaceWith($from.index(), $to.indexAfter(), node.type)) return invalid();
    // The replaced block must survive a markdown round trip as the same single block holding the answer.
    const parent = $from.parent;
    const next = parent.replace($from.parentOffset, $to.parentOffset, new Slice(formatted ?? Fragment.from(node), 0, 0));
    next.check();
    if (formatted && !roundTrip(schema, [next]).firstChild?.eq(next)) return invalid();
    if (!blockRoundTripsAs(schema, next, text)) return invalid();
    return { kind: 'inline', from: captured.from, to: captured.to, node, ...(formatted ? { formatted } : {}), previewText: text };
  } catch {
    return invalid();
  }
}

export function roundTrip(schema: Schema, nodes: readonly PMNode[]): PMNode {
  const json: PMDoc = { type: 'doc', content: nodes.map((n) => n.toJSON() as PMDoc['content'][number]) };
  return PMNode.fromJSON(schema, markdownToPM(pmToMarkdown(json)));
}

function blockRoundTripsAs(schema: Schema, block: PMNode, answer: string): boolean {
  const back = roundTrip(schema, [block]);
  if (back.childCount !== 1) return false;
  const only = back.child(0);
  if (only.type !== block.type || !only.textContent.includes(answer)) return false;
  // The codec must not read part of the answer as a mark the selection did not have (a bare URL
  // becomes a link on the next load): every mark after the round trip was there before it.
  const allowed = new Set<string>();
  block.descendants((n) => {
    n.marks.forEach((m) => allowed.add(m.type.name));
  });
  let clean = true;
  only.descendants((n) => {
    if (n.marks.some((m) => !allowed.has(m.type.name))) clean = false;
  });
  return clean;
}

// ------------------------------------------------------------------ steps

function splitSteps(answer: string): string[] | null {
  const lines = answer
    .trim()
    .split(LINE_BREAK)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length < AI_STEPS_MIN || lines.length > AI_STEPS_MAX) return null;
  for (const line of lines) {
    if (line.length > AI_STEP_MAX_CHARS) return null;
    if (CONTROL.test(line) || FENCE.test(line) || STEP_STRUCTURE.test(line) || HTML_LIKE.test(line)) return null;
  }
  return lines;
}

function buildList(schema: Schema, steps: readonly string[]): PMNode {
  const { orderedList, listItem, paragraph } = schema.nodes;
  if (!orderedList || !listItem || !paragraph) throw new Error('schema has no ordered list');
  const items = steps.map((step) => listItem.create(null, paragraph.create(null, schema.text(step))));
  const list = orderedList.create(null, items);
  list.check();
  return list;
}

/** The nodes the round-trip check compares: the whole document, or a window around the block. */
function scopeOf(doc: PMNode, index: number): PMNode[] {
  const all: PMNode[] = [];
  doc.forEach((child) => all.push(child));
  if (doc.content.size <= WHOLE_DOC_LIMIT) return all;
  return all.slice(Math.max(0, index - WINDOW_BLOCKS), index + WINDOW_BLOCKS + 1);
}

/**
 * Proves the codec turns "paragraph -> list" into exactly one new list: take the document
 * before and after the replacement through markdown and back, then require that the only block
 * that differs is the one holding the new list, which has exactly the requested items.
 * Comparing round-tripped to round-tripped means a source that the codec would normalise
 * anyway (first-edit normalisation) is not blamed on the AI.
 */
function listRoundTrips(schema: Schema, oldDoc: PMNode, newDoc: PMNode, index: number, steps: readonly string[], oldText: string): boolean {
  const a = roundTrip(schema, scopeOf(oldDoc, index));
  const b = roundTrip(schema, scopeOf(newDoc, index));
  if (a.childCount !== b.childCount) return false;
  let changed = -1;
  for (let i = 0; i < a.childCount; i++) {
    if (a.child(i).eq(b.child(i))) continue;
    if (changed >= 0) return false;
    changed = i;
  }
  if (changed < 0) return false;
  const was = a.child(changed);
  const now = b.child(changed);
  if (was.type.name !== 'paragraph' || was.textContent !== oldText) return false;
  if (now.type.name !== 'orderedList' || now.childCount !== steps.length) return false;
  for (let i = 0; i < steps.length; i++) {
    const item = now.child(i);
    const para = item.childCount === 1 ? item.child(0) : null;
    if (item.type.name !== 'listItem' || !para || para.type.name !== 'paragraph') return false;
    const text = para.childCount === 1 ? para.child(0) : null;
    if (!text || !text.isText || text.marks.length > 0 || text.text !== steps[i]) return false;
  }
  return true;
}

function prepareSteps(state: EditorState, captured: Captured, answer: string): PrepareResult {
  const trimmed = answer.trim();
  if (trimmed === AI_NO_CHANGE) return { unchanged: true };
  if (trimmed === captured.text) return { unchanged: true };
  if (trimmed.length > AI_MAX_OUTPUT_CHARS) return invalid();
  const steps = splitSteps(trimmed);
  if (!steps) return invalid();

  const { paragraphFrom: from, paragraphTo: to } = captured;
  if (from === undefined || to === undefined) return invalid();
  const { schema } = state;
  const { doc } = captured;
  try {
    const list = buildList(schema, steps);
    const $from = doc.resolve(from);
    const index = $from.index();
    const paragraph = $from.parent.maybeChild(index);
    if ($from.depth !== 0 || !paragraph || paragraph.type.name !== 'paragraph' || from + paragraph.nodeSize !== to) return invalid();
    if (!$from.parent.canReplaceWith(index, index + 1, list.type)) return invalid();
    const newDoc = doc.replace(from, to, new Slice(Fragment.from(list), 0, 0));
    newDoc.check();
    if (!listRoundTrips(schema, doc, newDoc, index, steps, captured.text)) return invalid();
    return { kind: 'ordered_list', from, to, node: list, steps };
  } catch {
    return invalid();
  }
}

// ------------------------------------------------------------------ public

/**
 * Validate `answer` for the captured selection and build the replacement node. Never throws and
 * never dispatches. `state.doc` must still be the captured document.
 */
export function prepareReplacement(state: EditorState, captured: Captured, answer: string): PrepareResult {
  if (state.doc !== captured.doc) return { invalid: MSG_STALE };
  return captured.feature === 'steps' ? prepareSteps(state, captured, answer) : prepareInline(state, captured, answer);
}

/** The slice of `EditorView` that applying needs (lets tests drive it without a DOM). */
export interface ReplacementTarget {
  readonly state: EditorState;
  dispatch(tr: Transaction): void;
}

/**
 * Builds the accepted transaction. Exposed for tests; use `applyReplacement`.
 * One document change, the suggestion plugin told it is its own, history group closed.
 */
export function buildReplacementTransaction(state: EditorState, prepared: Prepared): Transaction {
  const content = prepared.kind === 'inline' && prepared.formatted ? prepared.formatted : prepared.node;
  const tr = state.tr.replaceWith(prepared.from, prepared.to, content);
  const end = prepared.from + (content instanceof Fragment ? content.size : content.nodeSize);
  if (prepared.kind === 'inline') {
    tr.setSelection(TextSelection.create(tr.doc, prepared.from, end));
  } else {
    tr.setSelection(Selection.near(tr.doc.resolve(end), -1));
  }
  return markAccepted(tr);
}

export function markAccepted(tr: Transaction): Transaction {
  const meta: SuggestionMeta = { type: 'accept' };
  tr.setMeta(aiSuggestionKey, meta);
  // Tiptap's Link autolinks the last word of a changed range; the preview showed plain text.
  tr.setMeta('preventAutolink', true);
  return closeHistory(tr);
}

/**
 * Replace the captured range with the prepared content as ONE undo step.
 *
 *  1. the replacement transaction, with `closeHistory` so earlier typing does not merge into it;
 *  2. an empty transaction that also closes the history group, so typing right after it (inside
 *     prosemirror-history's 500 ms grouping window) starts a new group instead of joining it.
 *
 * Returns false, changing nothing, when the document is no longer the captured one.
 */
export function applyReplacement(view: ReplacementTarget, prepared: Prepared, captured: Captured): boolean {
  return dispatchAccepted(view, captured.doc, (state) => buildReplacementTransaction(state, prepared));
}

export function dispatchAccepted(view: ReplacementTarget, doc: PMNode, build: (state: EditorState) => Transaction): boolean {
  const { state } = view;
  if (state.doc !== doc) return false;
  view.dispatch(build(state));
  view.dispatch(closeHistory(view.state.tr).setMeta('addToHistory', false));
  return true;
}

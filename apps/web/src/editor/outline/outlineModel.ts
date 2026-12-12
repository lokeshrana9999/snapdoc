/**
 * The outline's data, kept off React: rows (what is drawn) and positions (where each heading is
 * now), updated per transaction.
 *
 * - A selection-only or metadata transaction leaves the document identical: nothing runs.
 * - A document transaction whose steps cannot change a heading or an image only moves the
 *   positions through the transaction's mapping (O(headings) number maps, no document walk).
 * - Anything else re-walks the document once (`headingsOf`) and keeps the rows whose content did
 *   not change as the same objects, with the same ids, so React neither re-renders nor remounts them.
 *
 * `pos` is kept out of the rows on purpose: typing above a heading moves every position below it,
 * and a row that carried its position would change on every keystroke.
 */
import type { Node as PMNode } from '@tiptap/pm/model';
import { AddMarkStep, RemoveMarkStep, ReplaceStep } from '@tiptap/pm/transform';
import type { Transaction } from '@tiptap/pm/state';
import { headingsOf, type OutlineEntry } from './headings';

export interface OutlineRow {
  /** Stable for the life of the heading across edits above it, text edits and neighbouring inserts. */
  id: string;
  level: number;
  text: string;
  /** `src` of the first image in the section, if any. */
  image: string | null;
}

export interface OutlineSnapshot {
  /** The document these rows and positions describe. */
  doc: PMNode;
  /** Same array (and same row objects) as before whenever nothing visible changed. */
  rows: OutlineRow[];
  /** Position of each row's heading in `doc`, same order as `rows`. */
  positions: number[];
  nextId: number;
}

type Walk = (doc: PMNode) => OutlineEntry[];

const sameRow = (row: OutlineRow, e: OutlineEntry): boolean =>
  row.level === e.level && row.text === e.text && row.image === e.image;

/**
 * Ids for the new entries. The longest unchanged prefix and suffix keep their rows; whatever is
 * left in between pairs up in order (a heading edited in place keeps its id), and extras are new.
 */
function matchRows(prev: readonly OutlineRow[], entries: readonly OutlineEntry[], firstFreeId: number): { rows: OutlineRow[]; nextId: number } {
  const rows: OutlineRow[] = new Array<OutlineRow>(entries.length);
  let nextId = firstFreeId;
  const fresh = (e: OutlineEntry): OutlineRow => ({ id: `h${nextId++}`, level: e.level, text: e.text, image: e.image });
  const take = (row: OutlineRow | undefined, e: OutlineEntry): OutlineRow =>
    !row ? fresh(e) : sameRow(row, e) ? row : { id: row.id, level: e.level, text: e.text, image: e.image };

  let head = 0;
  while (head < prev.length && head < entries.length && sameRow(prev[head]!, entries[head]!)) {
    rows[head] = prev[head]!;
    head++;
  }
  let tail = 0;
  while (
    tail < prev.length - head &&
    tail < entries.length - head &&
    sameRow(prev[prev.length - 1 - tail]!, entries[entries.length - 1 - tail]!)
  ) {
    rows[entries.length - 1 - tail] = prev[prev.length - 1 - tail]!;
    tail++;
  }
  const midPrev = prev.length - head - tail;
  for (let i = 0; i < entries.length - head - tail; i++) rows[head + i] = take(i < midPrev ? prev[head + i] : undefined, entries[head + i]!);
  return { rows, nextId };
}

function build(prev: OutlineSnapshot | null, doc: PMNode, walk: Walk): OutlineSnapshot {
  const entries = walk(doc);
  const { rows, nextId } = matchRows(prev?.rows ?? [], entries, prev?.nextId ?? 0);
  const same = prev !== null && prev.rows.length === rows.length && prev.rows.every((r, i) => r === rows[i]);
  return { doc, rows: same ? prev.rows : rows, positions: entries.map((e) => e.pos), nextId };
}

export function createOutline(doc: PMNode, walk: Walk = headingsOf): OutlineSnapshot {
  return build(null, doc, walk);
}

const isOutlineNode = (n: PMNode): boolean => n.type.name === 'heading' || n.type.name === 'image';

function containsOutlineNode(doc: PMNode, from: number, to: number): boolean {
  let hit = false;
  doc.nodesBetween(from, to, (n) => {
    if (hit) return false;
    if (isOutlineNode(n)) hit = true;
    return !hit;
  });
  return hit;
}

/**
 * Can this transaction change the outline's rows? True when a step's replaced range (read in the
 * document before the step, ancestors included) or inserted slice holds a heading or an image,
 * and for every step this cannot reason about (node markup, attribute and wrapping steps).
 * Typing or deleting inside a paragraph is false: the heading above it is untouched.
 */
export function touchesOutline(tr: Transaction): boolean {
  for (let i = 0; i < tr.steps.length; i++) {
    const step = tr.steps[i]!;
    if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) continue; // marks change neither text nor src
    if (!(step instanceof ReplaceStep)) return true;
    let inserted = false;
    step.slice.content.descendants((n) => {
      if (isOutlineNode(n)) inserted = true;
      return !inserted;
    });
    if (inserted || containsOutlineNode(tr.docs[i]!, step.from, step.to)) return true;
  }
  return false;
}

/**
 * The snapshot for `doc` after `trs` (the applied transactions that led from `prev.doc` to `doc`).
 * Returns `prev` itself when the document did not change. If `trs` do not connect `prev.doc` to
 * `doc` (a state change that bypassed the event), it re-walks rather than guess.
 */
export function updateOutline(prev: OutlineSnapshot, trs: readonly Transaction[], doc: PMNode, walk: Walk = headingsOf): OutlineSnapshot {
  if (doc === prev.doc) return prev;
  let connected = trs.length > 0 && trs[0]!.before === prev.doc && trs[trs.length - 1]!.doc === doc;
  for (let i = 1; connected && i < trs.length; i++) connected = trs[i]!.before === trs[i - 1]!.doc;
  if (!connected || trs.some(touchesOutline)) return build(prev, doc, walk);
  let positions = prev.positions;
  for (const tr of trs) {
    if (!tr.docChanged) continue;
    const mapping = tr.mapping;
    positions = positions.map((p) => mapping.map(p));
  }
  return { doc, rows: prev.rows, positions, nextId: prev.nextId };
}

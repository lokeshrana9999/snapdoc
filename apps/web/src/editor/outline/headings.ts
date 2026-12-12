import type { Node as PMNode } from '@tiptap/pm/model';
import { perfCount } from '../../perf';

export interface OutlineEntry {
  /** Position of the heading node (before it). */
  pos: number;
  level: number;
  text: string;
  /** `src` of the first image under this heading (before the next heading), if any. */
  image: string | null;
}

/**
 * Top-level headings of the document, in order. Headings inside quotes, lists or tables are not
 * part of the outline (the PDF's bookmarks skip them too: they are not section titles).
 * Empty headings are skipped.
 */
export function headingsOf(doc: PMNode): OutlineEntry[] {
  perfCount('headingsOf');
  const out: OutlineEntry[] = [];
  let open: OutlineEntry | null = null; // the entry whose section the walk is inside
  doc.forEach((node, offset) => {
    if (node.type.name === 'heading') {
      const text = node.textContent.replace(/\s+/g, ' ').trim();
      open = text ? { pos: offset, level: Number(node.attrs.level) || 1, text, image: null } : null;
      if (open) out.push(open);
      return;
    }
    const section: OutlineEntry | null = open;
    if (!section || section.image !== null) return;
    const take = (n: PMNode): boolean => {
      if (section.image !== null) return false;
      if (n.type.name !== 'image') return true;
      section.image = String(n.attrs.src ?? '') || null;
      return false;
    };
    if (take(node)) node.descendants(take);
  });
  return out;
}

/** Same entries, compared cheaply: lets the outline skip re-renders while typing in a paragraph. */
export function sameOutline(a: OutlineEntry[], b: OutlineEntry[]): boolean {
  return a.length === b.length && a.every((x, i) => x.pos === b[i]!.pos && x.level === b[i]!.level && x.text === b[i]!.text && x.image === b[i]!.image);
}

/** The line a heading must cross to count as "current": 55 % of the scroller's height from its top. */
export const ACTIVE_FRACTION = 0.55;
export function activeLine(scrollerHeight: number): number {
  return scrollerHeight * ACTIVE_FRACTION;
}

/**
 * The entry whose section contains `y`: the last heading whose top is at or above `y`.
 * `tops` are the headings' top offsets in the same order as the entries, ascending (see
 * `ascending`); -1 before the first. Binary search: O(log n) per scroll frame.
 */
export function activeIndex(tops: readonly number[], y: number): number {
  let lo = 0;
  let hi = tops.length; // first index whose top is below y's line (tops[i] > y), or length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (tops[mid]! <= y) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/**
 * Make measured tops safe to binary-search: a heading with no DOM (NaN) counts as infinitely far
 * down, and nothing may sit above the heading before it. The result matches what the old linear
 * scan did, which stopped at the first heading below the line.
 */
export function ascending(tops: readonly number[]): number[] {
  const out = new Array<number>(tops.length);
  let floor = -Infinity;
  for (let i = 0; i < tops.length; i++) {
    const t = Number.isNaN(tops[i]!) ? Infinity : tops[i]!;
    floor = Math.max(floor, t);
    out[i] = floor;
  }
  return out;
}

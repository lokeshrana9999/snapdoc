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
 * `tops` are the headings' top offsets in the same order as the entries; -1 before the first.
 */
export function activeIndex(tops: number[], y: number): number {
  let active = -1;
  for (let i = 0; i < tops.length; i++) {
    if (tops[i]! <= y) active = i;
    else break;
  }
  return active;
}

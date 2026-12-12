import type { Node as PMNode } from '@tiptap/pm/model';

export interface OutlineEntry {
  /** Position of the heading node (before it). */
  pos: number;
  level: number;
  text: string;
}

/**
 * Top-level headings of the document, in order. Headings inside quotes, lists or tables are not
 * part of the outline (the PDF's bookmarks skip them too: they are not section titles).
 * Empty headings are skipped.
 */
export function headingsOf(doc: PMNode): OutlineEntry[] {
  const out: OutlineEntry[] = [];
  doc.forEach((node, offset) => {
    if (node.type.name !== 'heading') return;
    const text = node.textContent.replace(/\s+/g, ' ').trim();
    if (text) out.push({ pos: offset, level: Number(node.attrs.level) || 1, text });
  });
  return out;
}

/** Same entries, compared cheaply: lets the outline skip re-renders while typing in a paragraph. */
export function sameOutline(a: OutlineEntry[], b: OutlineEntry[]): boolean {
  return a.length === b.length && a.every((x, i) => x.pos === b[i]!.pos && x.level === b[i]!.level && x.text === b[i]!.text);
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

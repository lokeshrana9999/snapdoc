/**
 * Label measurement against bundled Inter (see inter-widths.ts) and explicit two-line wrapping.
 * Both renderers draw with kerning off, so a line's width is the sum of its advances; the
 * flow-pdf suite checks these numbers against Chromium's own measurement.
 */
import { INTER_CHARS, INTER_WIDTHS } from './inter-widths';

export type Weight = 400 | 600 | 700;

const INDEX = new Map(INTER_CHARS.map((code, index) => [code, index]));
// Wide scripts (CJK, Hangul, fullwidth forms) take a full em; anything else unknown 0.62 em.
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|[\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;

/** Width in px of `text` at `size` px. */
export function measure(text: string, size: number, weight: Weight): number {
  const widths = INTER_WIDTHS[weight];
  let total = 0;
  for (const ch of text) {
    const index = INDEX.get(ch.codePointAt(0)!);
    total += index === undefined ? (WIDE.test(ch) ? 1000 : 620) : widths[index]!;
  }
  return (total * size) / 1000;
}

export interface Wrapped {
  lines: string[];
  /** False when the label needed more than `maxLines` lines and the last one was cut with an ellipsis. */
  fits: boolean;
}

function splitLong(word: string, width: number, size: number, weight: Weight): string[] {
  const parts: string[] = [];
  let current = '';
  for (const ch of word) {
    if (current && measure(current + ch, size, weight) > width) {
      parts.push(current);
      current = ch;
    } else current += ch;
  }
  if (current) parts.push(current);
  return parts;
}

/** Greedy word wrap into at most `maxLines` lines of `width` px. Deterministic. */
export function wrap(text: string, width: number, size: number, weight: Weight, maxLines = 2): Wrapped {
  const lines: string[] = [];
  for (const word of text.split(/ +/).flatMap((w) => splitLong(w, width, size, weight))) {
    const last = lines.at(-1);
    if (last !== undefined && measure(`${last} ${word}`, size, weight) <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  if (lines.length <= maxLines) return { lines, fits: true };
  const kept = lines.slice(0, maxLines);
  let tail = `${kept[maxLines - 1]!} ${lines.slice(maxLines).join(' ')}`;
  while (tail && measure(`${tail}…`, size, weight) > width) tail = [...tail].slice(0, -1).join('').trimEnd();
  kept[maxLines - 1] = `${tail}…`;
  return { lines: kept, fits: false };
}

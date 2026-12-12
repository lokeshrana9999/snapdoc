/** Line diff (Myers, O((N+M)·D)) for the history preview. Pure; no I/O. */
import type { DiffLine, TextDiff } from '@snapdoc/contracts';

/** Past this many edits (D) the diff stops and reports `truncated`: the preview stays responsive. */
export const MAX_EDITS = 4000;

function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Shortest edit script from `a` to `b` as eq/del/add lines, in document order. */
function myers(a: string[], b: string[], maxEdits: number): DiffLine[] | null {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, maxEdits);
  const offset = max + 1;
  let v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    const next = v.slice();
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!);
      let x = down ? v[offset + k + 1]! : v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      next[offset + k] = x;
      if (x >= n && y >= m) return backtrack(a, b, [...trace, next].slice(1), offset, d);
    }
    v = next;
  }
  return null;
}

function backtrack(a: string[], b: string[], trace: Int32Array[], offset: number, dEnd: number): DiffLine[] {
  const out: DiffLine[] = [];
  let x = a.length;
  let y = b.length;
  for (let d = dEnd; d > 0; d--) {
    const v = trace[d - 1]!; // state after step d-1
    const k = x - y;
    const down = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!);
    const prevK = down ? k + 1 : k - 1;
    const prevX = v[offset + prevK]!;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) out.push({ op: 'eq', text: a[--x]! }), y--;
    if (down) out.push({ op: 'add', text: b[--y]! });
    else out.push({ op: 'del', text: a[--x]! });
  }
  while (x > 0 && y > 0) out.push({ op: 'eq', text: a[--x]! }), y--;
  return out.reverse();
}

/** Diff `from` -> `to` by lines. Lines only in `to` are `add`, lines only in `from` are `del`. */
export function diffLines(from: string, to: string, maxEdits = MAX_EDITS): TextDiff {
  const a = splitLines(from);
  const b = splitLines(to);
  // Trim the common head and tail first: typical edits touch a few lines of a long document.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const middle = myers(a.slice(head, a.length - tail), b.slice(head, b.length - tail), maxEdits);
  if (!middle) return { lines: [], added: 0, removed: 0, truncated: true };
  const lines: DiffLine[] = [
    ...a.slice(0, head).map((text): DiffLine => ({ op: 'eq', text })),
    ...middle,
    ...a.slice(a.length - tail).map((text): DiffLine => ({ op: 'eq', text })),
  ];
  return {
    lines,
    added: lines.filter((l) => l.op === 'add').length,
    removed: lines.filter((l) => l.op === 'del').length,
    truncated: false,
  };
}

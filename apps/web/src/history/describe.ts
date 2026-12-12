/** Words for the history drawer. Pure, so it is tested without a DOM. */
import type { DiffLine, ImageChange, VersionSummary } from '@snapdoc/contracts';

const KIND_LABEL: Record<VersionSummary['kind'], string> = {
  auto: 'Auto-saved',
  manual: 'Saved version',
  export: 'Exported PDF',
  restore: 'Restored',
  import: 'Imported',
  conflict: 'Rejected save',
};

const LABEL_TEXT: Record<string, string> = {
  idle: 'after a pause in editing',
  'image edit': 'after an image edit',
  'before restore': 'before a restore',
  imported: 'as first opened',
  'edited on disk': 'edited outside the app',
  export: '',
};

/** Title of a timeline entry, eg "Auto-saved after an image edit". */
export function versionTitle(v: Pick<VersionSummary, 'kind' | 'label'>): string {
  const base = KIND_LABEL[v.kind];
  if (!v.label) return base;
  if (v.kind === 'manual') return v.label;
  if (v.kind === 'restore') return 'Restored an earlier version';
  const known = LABEL_TEXT[v.label];
  if (known !== undefined) return known ? `${base} ${known}` : base;
  return `${base}: ${v.label}`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "312 words · 2 of 3 images edited". */
export function statsLine(v: Pick<VersionSummary, 'stats' | 'hasImages'>): string {
  if (!v.stats) return v.hasImages ? '' : 'Text only';
  const parts = [plural(v.stats.words, 'word')];
  if (v.stats.images > 0) parts.push(`${v.stats.editedImages} of ${plural(v.stats.images, 'image')} edited`);
  return parts.join(' · ');
}

/** "just now", "5 min ago", "3 h ago", else a date and time. */
export function relativeTime(iso: string, now: number = Date.now()): string {
  const then = Date.parse(iso);
  const seconds = Math.round((now - then) / 1000);
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min ago`;
  if (seconds < 6 * 3600) return `${Math.round(seconds / 3600)} h ago`;
  return new Date(then).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

const TOOL_NAMES: Record<string, [string, string]> = {
  rect: ['rectangle', 'rectangles'],
  ellipse: ['ellipse', 'ellipses'],
  arrow: ['arrow', 'arrows'],
  text: ['text label', 'text labels'],
  blur: ['blur', 'blurs'],
};

function toolCount(type: string, n: number): string {
  const [one, many] = TOOL_NAMES[type] ?? [`${type} item`, `${type} items`];
  return `${n} ${n === 1 ? one : many}`;
}

/** Item counts as words: "1 blur, 2 arrows", or "no edits". */
export function countsText(counts: Record<string, number>): string {
  const parts = Object.entries(counts).filter(([, n]) => n > 0).map(([type, n]) => toolCount(type, n));
  return parts.length ? parts.join(', ') : 'no edits';
}

/** What restoring does to one image, eg "now 1 blur; in this version 2 blurs, 1 arrow (crop changes)". */
export function imageChangeText(change: ImageChange): string {
  const verbs: string[] = [];
  if (change.added) verbs.push(`brings back ${plural(change.added, 'item')}`);
  if (change.removed) verbs.push(`removes ${plural(change.removed, 'item')}`);
  if (change.changed) verbs.push(`moves or restyles ${plural(change.changed, 'item')}`);
  if (change.cropChanged) verbs.push('changes the crop');
  return `Restore ${verbs.join(', ')}: now ${countsText(change.before)}; this version has ${countsText(change.after)}.`;
}

export type DiffRow = DiffLine | { op: 'skip'; count: number };

/** Keep `context` unchanged lines around each change and fold the rest into "skip" rows. */
export function foldDiff(lines: readonly DiffLine[], context = 2): DiffRow[] {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, i) => {
    if (line.op === 'eq') return;
    for (let j = Math.max(0, i - context); j <= Math.min(lines.length - 1, i + context); j++) keep[j] = true;
  });
  const rows: DiffRow[] = [];
  let skipped = 0;
  lines.forEach((line, i) => {
    if (keep[i]) {
      if (skipped) rows.push({ op: 'skip', count: skipped });
      skipped = 0;
      rows.push(line);
    } else skipped++;
  });
  if (skipped) rows.push({ op: 'skip', count: skipped });
  return rows;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** An explicit time for a version row: "12 Dec, 14:05" (the year is added when it is not this one). */
export function formatWhen(iso: string, now: number = Date.now()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const two = (n: number) => String(n).padStart(2, '0');
  const year = d.getFullYear() === new Date(now).getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${year}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** Where a version came from. Snapdoc has no accounts, so the source stands in for the author. */
export const VERSION_SOURCE: Record<VersionSummary['kind'], string> = {
  auto: 'Auto-save',
  manual: 'You saved',
  export: 'PDF export',
  restore: 'Restore',
  import: 'Import',
  conflict: 'Rejected save',
};

/** What restoring does to the marks on one image, in four counts. */
export interface MarkCounts {
  /** Only in this version: restoring brings them back. */
  restored: number;
  /** Only in the document now: restoring removes them. */
  removed: number;
  /** In both, but moved or restyled. */
  moved: number;
  /** In both, unchanged. */
  retained: number;
}

export function markCounts(change: ImageChange): MarkCounts {
  const inVersion = Object.values(change.after).reduce((sum, n) => sum + n, 0);
  return {
    restored: change.added,
    removed: change.removed,
    moved: change.changed,
    retained: Math.max(0, inVersion - change.added - change.changed),
  };
}

export type WordOp = 'eq' | 'del' | 'ins';
export interface WordSeg {
  op: WordOp;
  text: string;
}

/** Words with the space after each, so joined segments read back as the original line. */
const wordsOf = (text: string): string[] => text.match(/^\s+|\S+\s*/g) ?? [];

/** The word diff is quadratic: past this many word pairs a whole line counts as replaced. */
const WORD_DIFF_BUDGET = 160_000;

function pushSeg(out: WordSeg[], op: WordOp, text: string): void {
  const last = out[out.length - 1];
  if (last?.op === op) last.text += text;
  else out.push({ op, text });
}

/**
 * Word-level diff from `from` (the document now) to `to` (the version): `del` words are only in
 * `from`, `ins` words only in `to`. The `eq` and `del` text joined is `from`, the `eq` and `ins`
 * text is `to` (up to the space after a word that ends the line).
 */
export function wordDiff(from: string, to: string): WordSeg[] {
  const a = wordsOf(from);
  const b = wordsOf(to);
  const out: WordSeg[] = [];
  if (a.length * b.length > WORD_DIFF_BUDGET) {
    if (from) out.push({ op: 'del', text: from });
    if (to) out.push({ op: 'ins', text: to });
    return out;
  }
  const same = (i: number, j: number) => a[i]!.trimEnd() === b[j]!.trimEnd();
  // common[i][j]: how many words a[i..] and b[j..] share, in order.
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i]![j] = same(i, j) ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && same(i, j)) {
      pushSeg(out, 'eq', a[i]!);
      i++;
      j++;
    } else if (j >= b.length || (i < a.length && common[i + 1]![j]! >= common[i]![j + 1]!)) {
      pushSeg(out, 'del', a[i]!);
      i++;
    } else {
      pushSeg(out, 'ins', b[j]!);
      j++;
    }
  }
  return out;
}

const textOf = (row: DiffRow): string => (row.op === 'skip' ? '' : row.text);

/**
 * The word diff of a pair of lines is quadratic and is asked for twice (the selected row's summary,
 * then the Changes panel) and again whenever a version is opened a second time. Remember the last few
 * results by their two texts. The segments are never modified once built, so sharing them is safe.
 */
const WORD_DIFF_MEMO_MAX = 64;
const wordDiffMemo = new Map<string, WordSeg[]>();

function wordDiffMemoized(from: string, to: string): WordSeg[] {
  const key = `${from.length}:${from}\u0000${to}`;
  const hit = wordDiffMemo.get(key);
  if (hit) {
    wordDiffMemo.delete(key);
    wordDiffMemo.set(key, hit);
    return hit;
  }
  const segs = wordDiff(from, to);
  wordDiffMemo.set(key, segs);
  if (wordDiffMemo.size > WORD_DIFF_MEMO_MAX) wordDiffMemo.delete(wordDiffMemo.keys().next().value as string);
  return segs;
}

/** Pair each run of removed lines with the run of restored lines beside it (either order), line by line. */
function pairLines(rows: readonly DiffRow[]): { del: number; add: number }[] {
  const pairs: { del: number; add: number }[] = [];
  const runEnd = (from: number, op: DiffRow['op']) => {
    let end = from;
    while (end < rows.length && rows[end]!.op === op) end++;
    return end;
  };
  let i = 0;
  while (i < rows.length) {
    const op = rows[i]!.op;
    if (op !== 'add' && op !== 'del') {
      i++;
      continue;
    }
    const firstEnd = runEnd(i, op);
    const secondEnd = runEnd(firstEnd, op === 'del' ? 'add' : 'del');
    const count = Math.min(firstEnd - i, secondEnd - firstEnd);
    for (let k = 0; k < count; k++) {
      pairs.push(op === 'del' ? { del: i + k, add: firstEnd + k } : { del: firstEnd + k, add: i + k });
    }
    i = secondEnd;
  }
  return pairs;
}

/**
 * The words of every line that has a partner (a removed line next to a restored one), with the
 * changed words marked: a `del` row gets its `eq` and `del` words, an `add` row its `eq` and
 * `ins` words. `null` for a line with no partner: show it whole.
 */
export function pairWordRows(rows: readonly DiffRow[]): (WordSeg[] | null)[] {
  const result: (WordSeg[] | null)[] = rows.map(() => null);
  for (const { del, add } of pairLines(rows)) {
    const segs = wordDiffMemoized(textOf(rows[del]!), textOf(rows[add]!));
    result[del] = segs.filter((s) => s.op !== 'ins');
    result[add] = segs.filter((s) => s.op !== 'del');
  }
  return result;
}

const CONTEXT_WORDS = 4;

/** Keep a few words of an unchanged run, on the side that touches a change. */
function clipContext(text: string, side: 'before' | 'after' | 'between'): string {
  const words = wordsOf(text);
  if (side === 'before') return words.length > CONTEXT_WORDS ? `…${words.slice(-CONTEXT_WORDS).join('')}` : text;
  if (side === 'after') return words.length > CONTEXT_WORDS ? `${words.slice(0, CONTEXT_WORDS).join('').trimEnd()}…` : text;
  return words.length > CONTEXT_WORDS * 2
    ? `${words.slice(0, CONTEXT_WORDS).join('').trimEnd()}… ${words.slice(-CONTEXT_WORDS).join('')}`
    : text;
}

const SUMMARY_WORDS = 10;

/**
 * One short line for a version row: the first change at word level with a little context, eg
 * "Test access in [a browser][a private window] before enforcing". Null when nothing changed.
 */
export function summarizeChange(lines: readonly DiffLine[]): WordSeg[] | null {
  const pair = pairLines(lines)[0];
  if (pair) {
    const segs = wordDiffMemoized(lines[pair.del]!.text, lines[pair.add]!.text);
    const first = segs.findIndex((s) => s.op !== 'eq');
    const last = segs.length - 1 - [...segs].reverse().findIndex((s) => s.op !== 'eq');
    // Lines that differ only in spacing have no changed word: fall through to the plain line.
    if (first >= 0) {
      return segs.map((seg, index) =>
        seg.op === 'eq' ? { op: 'eq', text: clipContext(seg.text, index < first ? 'before' : index > last ? 'after' : 'between') } : seg,
      );
    }
  }
  const line = lines.find((l) => l.op !== 'eq');
  if (!line) return null;
  const words = wordsOf(line.text.trim());
  const text = words.slice(0, SUMMARY_WORDS).join('').trimEnd() + (words.length > SUMMARY_WORDS ? '…' : '');
  return text ? [{ op: line.op === 'add' ? 'ins' : 'del', text }] : null;
}

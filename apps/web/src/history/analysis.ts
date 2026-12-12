/**
 * Everything the drawer says about one version's text diff, worked out once per diff: the one-line
 * summary of the selected row, the folded rows of the Changes panel and their word marks. The
 * summary and the panel need the same first word diff, and the panel is mounted again every time
 * the user comes back from the Preview tab, so neither is recomputed (see also the word-diff memo
 * in describe.ts, which keeps the work across reloads of the same version).
 */
import type { TextDiff } from '@snapdoc/contracts';
import { foldDiff, pairWordRows, summarizeChange, type DiffRow, type WordSeg } from './describe';

export interface DiffAnalysis {
  /** Folded rows, as the Changes panel draws them. Empty when the diff is truncated or has no change. */
  rows: readonly DiffRow[];
  /** Word marks per row (same indexes as `rows`); null for a row shown whole. */
  words: readonly (WordSeg[] | null)[];
  /** The first change at word level, for the selected row of the timeline; null when there is none. */
  summary: WordSeg[] | null;
}

const NONE: DiffAnalysis = { rows: [], words: [], summary: null };

const cache = new WeakMap<TextDiff, DiffAnalysis>();

/** The analysis of `diff`; the same object for the same `diff`. A truncated diff costs nothing. */
export function analyzeDiff(diff: TextDiff): DiffAnalysis {
  const hit = cache.get(diff);
  if (hit) return hit;
  let analysis = NONE;
  if (!diff.truncated) {
    // The summary first: its word diff is the one the panel's first changed pair needs (memoised).
    const summary = summarizeChange(diff.lines);
    // The panel shows rows only when something changes.
    const changed = diff.added > 0 || diff.removed > 0;
    const rows = changed ? foldDiff(diff.lines) : [];
    analysis = { rows, words: changed ? pairWordRows(rows) : [], summary };
  }
  cache.set(diff, analysis);
  return analysis;
}

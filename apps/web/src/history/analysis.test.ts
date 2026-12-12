import { describe, expect, it } from 'vitest';
import type { DiffLine, TextDiff } from '@snapdoc/contracts';
import { foldDiff, pairWordRows, summarizeChange } from './describe';
import { analyzeDiff } from './analysis';

const eq = (text: string): DiffLine => ({ op: 'eq', text });
const del = (text: string): DiffLine => ({ op: 'del', text });
const add = (text: string): DiffLine => ({ op: 'add', text });

function diffOf(lines: DiffLine[], truncated = false): TextDiff {
  return {
    lines,
    added: lines.filter((l) => l.op === 'add').length,
    removed: lines.filter((l) => l.op === 'del').length,
    truncated,
  };
}

const LINES = [
  eq('Heading'),
  eq('one'),
  eq('two'),
  eq('three'),
  del('Test access in a browser before enforcing SSO for every single user today'),
  add('Test access in a private window before enforcing SSO for every single user today'),
  del('only here now'),
  eq('four'),
  eq('five'),
  eq('six'),
  eq('seven'),
];

describe('analyzeDiff', () => {
  it('gives what the separate steps give: summary, folded rows, word marks', () => {
    const diff = diffOf(LINES);
    const analysis = analyzeDiff(diff);
    const rows = foldDiff(diff.lines);
    expect(analysis.summary).toEqual(summarizeChange(diff.lines));
    expect(analysis.rows).toEqual(rows);
    expect(analysis.words).toEqual(pairWordRows(rows));
  });

  it('works the word diff of the first changed pair once for the summary and the panel', () => {
    const analysis = analyzeDiff(diffOf(LINES));
    // The changed segments are the very same objects: one word diff served both.
    const summaryIns = analysis.summary?.find((s) => s.op === 'ins');
    const addRow = analysis.rows.findIndex((r) => r.op === 'add');
    const panelIns = analysis.words[addRow]?.find((s) => s.op === 'ins');
    expect(summaryIns).toBeDefined();
    expect(panelIns).toBe(summaryIns);
  });

  it('keeps the work across reloads of the same version (a new diff object with the same lines)', () => {
    const first = analyzeDiff(diffOf(LINES));
    const second = analyzeDiff(diffOf(LINES));
    expect(second).not.toBe(first);
    const insOf = (a: typeof first) => a.words[a.rows.findIndex((r) => r.op === 'add')]?.find((s) => s.op === 'ins');
    expect(insOf(second)).toBe(insOf(first));
    expect(second).toEqual(first);
  });

  it('is the same object for the same diff (returning from the Preview tab computes nothing)', () => {
    const diff = diffOf(LINES);
    expect(analyzeDiff(diff)).toBe(analyzeDiff(diff));
  });

  it('does no line or word work for a truncated diff, and shows no rows for an unchanged one', () => {
    const truncated = analyzeDiff(diffOf([], true));
    expect(truncated).toEqual({ rows: [], words: [], summary: null });
    const unchanged = analyzeDiff(diffOf([eq('a'), eq('b')]));
    expect(unchanged.rows).toEqual([]);
    expect(unchanged.words).toEqual([]);
    expect(unchanged.summary).toBeNull();
  });
});

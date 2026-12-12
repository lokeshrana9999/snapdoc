import { describe, expect, it } from 'vitest';
import {
  countsText,
  foldDiff,
  formatWhen,
  imageChangeText,
  markCounts,
  pairWordRows,
  relativeTime,
  statsLine,
  summarizeChange,
  VERSION_SOURCE,
  versionTitle,
  wordDiff,
  type DiffRow,
} from './describe';

describe('history wording', () => {
  it('titles each kind of version', () => {
    expect(versionTitle({ kind: 'auto', label: 'image edit' })).toBe('Auto-saved after an image edit');
    expect(versionTitle({ kind: 'auto', label: 'idle' })).toBe('Auto-saved after a pause in editing');
    expect(versionTitle({ kind: 'manual', label: 'Before review' })).toBe('Before review');
    expect(versionTitle({ kind: 'manual', label: null })).toBe('Saved version');
    expect(versionTitle({ kind: 'export', label: 'export' })).toBe('Exported PDF');
    expect(versionTitle({ kind: 'import', label: 'imported' })).toBe('Imported as first opened');
    expect(versionTitle({ kind: 'restore', label: 'restored version from x' })).toBe('Restored an earlier version');
    expect(versionTitle({ kind: 'conflict', label: 'rejected at rev 3' })).toBe('Rejected save: rejected at rev 3');
  });

  it('summarises stats', () => {
    expect(statsLine({ hasImages: true, stats: { words: 1, images: 3, editedImages: 1 } })).toBe('1 word · 1 of 3 images edited');
    expect(statsLine({ hasImages: true, stats: { words: 12, images: 0, editedImages: 0 } })).toBe('12 words');
    expect(statsLine({ hasImages: false, stats: null })).toBe('Text only');
  });

  it('says how long ago', () => {
    const now = Date.parse('2026-12-12T12:00:00Z');
    expect(relativeTime('2026-12-12T11:59:40Z', now)).toBe('just now');
    expect(relativeTime('2026-12-12T11:55:00Z', now)).toBe('5 min ago');
    expect(relativeTime('2026-12-12T09:00:00Z', now)).toBe('3 h ago');
    expect(relativeTime('2026-12-01T09:00:00Z', now)).not.toMatch(/ago/);
  });

  it('describes image edits in tool words', () => {
    expect(countsText({ blur: 1, arrow: 2, sparkle: 1 })).toBe('1 blur, 2 arrows, 1 sparkle item');
    expect(countsText({})).toBe('no edits');
    expect(imageChangeText({ name: 'a.png', before: {}, after: { blur: 1 }, added: 1, removed: 0, changed: 0, cropChanged: true }))
      .toBe('Restore brings back 1 item, changes the crop: now no edits; this version has 1 blur.');
  });

  it('writes an explicit time, with the year only when it is not this one', () => {
    const now = new Date(2026, 11, 12, 20, 0).getTime();
    expect(formatWhen(new Date(2026, 11, 12, 14, 5).toISOString(), now)).toBe('12 Dec, 14:05');
    expect(formatWhen(new Date(2026, 0, 3, 9, 30).toISOString(), now)).toBe('3 Jan, 09:30');
    expect(formatWhen(new Date(2025, 5, 30, 23, 59).toISOString(), now)).toBe('30 Jun 2025, 23:59');
    expect(formatWhen('not a date', now)).toBe('not a date');
  });

  it('names the source of every kind of version', () => {
    expect(Object.keys(VERSION_SOURCE).sort()).toEqual(['auto', 'conflict', 'export', 'import', 'manual', 'restore']);
    expect(VERSION_SOURCE.auto).toBe('Auto-save');
  });

  it('counts moved, retained, removed and restored marks of an image', () => {
    const change = { name: 'a.png', before: { blur: 1, arrow: 1 }, after: { blur: 2, arrow: 2 }, added: 1, removed: 0, changed: 1, cropChanged: false };
    expect(markCounts(change)).toEqual({ restored: 1, removed: 0, moved: 1, retained: 2 });
    expect(markCounts({ ...change, before: { blur: 3 }, after: {}, added: 0, removed: 3, changed: 0 }))
      .toEqual({ restored: 0, removed: 3, moved: 0, retained: 0 });
  });

  it('diffs two lines word by word', () => {
    expect(wordDiff('Test access in a browser before enforcing', 'Test access in a private window before enforcing')).toEqual([
      { op: 'eq', text: 'Test access in a ' },
      { op: 'del', text: 'browser ' },
      { op: 'ins', text: 'private window ' },
      { op: 'eq', text: 'before enforcing' },
    ]);
    expect(wordDiff('same words', 'same words')).toEqual([{ op: 'eq', text: 'same words' }]);
    expect(wordDiff('', 'new line')).toEqual([{ op: 'ins', text: 'new line' }]);
    expect(wordDiff('old line', '')).toEqual([{ op: 'del', text: 'old line' }]);
    // A change at the end of a line is not a change of the last word's trailing space.
    expect(wordDiff('keep this', 'keep this too').map((s) => s.op)).toEqual(['eq', 'ins']);
  });

  it('falls back to whole-line replacement past the diff budget', () => {
    const long = Array.from({ length: 500 }, (_, i) => `w${i}`).join(' ');
    expect(wordDiff(long, `${long} extra`)).toEqual([{ op: 'del', text: long }, { op: 'ins', text: `${long} extra` }]);
  });

  it('pairs removed and restored lines for word marks, and leaves lone lines whole', () => {
    const rows: DiffRow[] = [
      { op: 'eq', text: 'Intro' },
      { op: 'del', text: 'use a browser' },
      { op: 'add', text: 'use a private window' },
      { op: 'del', text: 'only here now' },
      { op: 'eq', text: 'End' },
    ];
    const words = pairWordRows(rows);
    expect(words[0]).toBeNull();
    expect(words[1]).toEqual([{ op: 'eq', text: 'use a ' }, { op: 'del', text: 'browser' }]);
    expect(words[2]).toEqual([{ op: 'eq', text: 'use a ' }, { op: 'ins', text: 'private window' }]);
    expect(words[3]).toBeNull();
    expect(words[4]).toBeNull();
    // Restored line first, removed line second: still a pair.
    const reversed = pairWordRows([{ op: 'add', text: 'one two' }, { op: 'del', text: 'one three' }]);
    expect(reversed[0]).toEqual([{ op: 'eq', text: 'one ' }, { op: 'ins', text: 'two' }]);
    expect(reversed[1]).toEqual([{ op: 'eq', text: 'one ' }, { op: 'del', text: 'three' }]);
  });

  it('summarises the first change on one line, with a little context', () => {
    expect(summarizeChange([{ op: 'eq', text: 'x' }])).toBeNull();
    expect(summarizeChange([])).toBeNull();
    expect(summarizeChange([
      { op: 'eq', text: 'Heading' },
      { op: 'del', text: 'Test access in a browser before enforcing SSO for every single user today' },
      { op: 'add', text: 'Test access in a private window before enforcing SSO for every single user today' },
    ])).toEqual([
      { op: 'eq', text: 'Test access in a ' },
      { op: 'del', text: 'browser ' },
      { op: 'ins', text: 'private window ' },
      { op: 'eq', text: 'before enforcing SSO for…' },
    ]);
    expect(summarizeChange([{ op: 'add', text: 'a b c d e f g h i j k l' }])).toEqual([{ op: 'ins', text: 'a b c d e f g h i j…' }]);
    expect(summarizeChange([{ op: 'del', text: 'gone' }])).toEqual([{ op: 'del', text: 'gone' }]);
  });

  it('folds long unchanged runs, keeping context around changes', () => {
    const eq = (t: string) => ({ op: 'eq' as const, text: t });
    const lines = [eq('1'), eq('2'), eq('3'), eq('4'), { op: 'add' as const, text: 'new' }, eq('5'), eq('6'), eq('7'), eq('8')];
    expect(foldDiff(lines, 1)).toEqual([
      { op: 'skip', count: 3 }, eq('4'), { op: 'add', text: 'new' }, eq('5'), { op: 'skip', count: 3 },
    ]);
    expect(foldDiff([eq('a')])).toEqual([{ op: 'skip', count: 1 }]);
  });
});

import { describe, expect, it } from 'vitest';
import { countsText, foldDiff, imageChangeText, relativeTime, statsLine, versionTitle } from './describe';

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

  it('folds long unchanged runs, keeping context around changes', () => {
    const eq = (t: string) => ({ op: 'eq' as const, text: t });
    const lines = [eq('1'), eq('2'), eq('3'), eq('4'), { op: 'add' as const, text: 'new' }, eq('5'), eq('6'), eq('7'), eq('8')];
    expect(foldDiff(lines, 1)).toEqual([
      { op: 'skip', count: 3 }, eq('4'), { op: 'add', text: 'new' }, eq('5'), { op: 'skip', count: 3 },
    ]);
    expect(foldDiff([eq('a')])).toEqual([{ op: 'skip', count: 1 }]);
  });
});

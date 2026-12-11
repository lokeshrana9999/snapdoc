import { describe, expect, it } from 'vitest';
import { canRedo, canUndo, commit, createHistory, MAX_HISTORY, redo, undo } from './history';
import { layerOf, rectItem } from './testUtils';

const L0 = layerOf();
const L1 = layerOf([rectItem('a')]);
const L2 = layerOf([rectItem('a'), rectItem('b')]);

describe('history', () => {
  it('each commit is one undo step, and redo walks forward again', () => {
    let h = createHistory(L0);
    expect(canUndo(h)).toBe(false);
    h = commit(h, L1);
    h = commit(h, L2);
    expect(h.present).toBe(L2);
    h = undo(h);
    expect(h.present).toBe(L1);
    expect(canRedo(h)).toBe(true);
    h = undo(h);
    expect(h.present).toBe(L0);
    expect(canUndo(h)).toBe(false);
    h = redo(redo(h));
    expect(h.present).toBe(L2);
    expect(canRedo(h)).toBe(false);
  });

  it('a new commit after undo drops the redo branch', () => {
    let h = commit(commit(createHistory(L0), L1), L2);
    h = undo(h);
    h = commit(h, layerOf([rectItem('c')]));
    expect(canRedo(h)).toBe(false);
  });

  it('ignores a commit that changes nothing', () => {
    const h = commit(createHistory(L1), layerOf([...L1.items]));
    expect(h.past).toHaveLength(0);
  });

  it('coalesces same-key commits inside the window into one entry', () => {
    let h = createHistory(L0);
    for (let i = 1; i <= 5; i++) {
      h = commit(h, layerOf([rectItem('a', i)]), { coalesce: 'x', now: 1000 + i * 100 });
    }
    expect(h.past).toHaveLength(1);
    h = undo(h);
    expect(h.present).toBe(L0);
  });

  it('does not coalesce across keys or after the idle window', () => {
    let h = createHistory(L0);
    h = commit(h, layerOf([rectItem('a', 1)]), { coalesce: 'x', now: 1000 });
    h = commit(h, layerOf([rectItem('a', 2)]), { coalesce: 'y', now: 1100 });
    h = commit(h, layerOf([rectItem('a', 3)]), { coalesce: 'y', now: 5000 });
    expect(h.past).toHaveLength(3);
  });

  it('an unlimited window merges a created item with its first text edit', () => {
    let h = createHistory(L0);
    h = commit(h, L1, { coalesce: 'create:a', window: Infinity, now: 0 });
    h = commit(h, layerOf([rectItem('a', 99)]), { coalesce: 'create:a', window: Infinity, now: 60_000 });
    expect(h.past).toHaveLength(1);
  });

  it('drops the entry when a coalesced edit returns to where it started', () => {
    const base = layerOf([rectItem('a')]);
    let h = createHistory(base);
    h = commit(h, layerOf([rectItem('a', 5)]), { coalesce: 'x', now: 0 });
    h = commit(h, base, { coalesce: 'x', now: 10 });
    expect(h.past).toHaveLength(0);
    expect(h.present).toBe(base);
  });

  it('caps the stack', () => {
    let h = createHistory(L0);
    for (let i = 1; i <= MAX_HISTORY + 20; i++) h = commit(h, layerOf([rectItem('a', i)]));
    expect(h.past).toHaveLength(MAX_HISTORY);
  });
});

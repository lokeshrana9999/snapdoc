import { describe, expect, it } from 'vitest';
import { AutoVersions } from '../src/services/auto-versions.js';
import { ManualTimers } from './fakes/index.js';

describe('AutoVersions', () => {
  it('waits for idleMs after the last change, one timer per document', () => {
    const timers = new ManualTimers();
    const taken: string[] = [];
    const auto = new AutoVersions(timers, (id) => taken.push(id), 60_000);
    auto.changed('a');
    auto.changed('a');
    auto.changed('b');
    expect(timers.due.size).toBe(2); // the second change of "a" re-armed, not added
    expect([...timers.due.values()].every((t) => t.ms === 60_000)).toBe(true);
    expect(auto.waiting().sort()).toEqual(['a', 'b']);
    timers.fireAll();
    expect(taken.sort()).toEqual(['a', 'b']);
    expect(auto.waiting()).toEqual([]);
  });

  it('logs a failing checkpoint instead of throwing', () => {
    const timers = new ManualTimers();
    const logs: string[] = [];
    const auto = new AutoVersions(timers, () => {
      throw new Error('disk full');
    }, 10, (m) => logs.push(m));
    auto.changed('a');
    expect(() => timers.fireAll()).not.toThrow();
    expect(logs).toEqual(['auto-version of a failed: disk full']);
  });

  it('flushAndStop takes waiting checkpoints now and ignores later changes', () => {
    const timers = new ManualTimers();
    const taken: string[] = [];
    const auto = new AutoVersions(timers, (id) => taken.push(id), 60_000);
    auto.changed('a');
    auto.flushAndStop();
    expect(taken).toEqual(['a']);
    expect(timers.due.size).toBe(0);
    auto.changed('b');
    expect(timers.due.size).toBe(0);
  });
});

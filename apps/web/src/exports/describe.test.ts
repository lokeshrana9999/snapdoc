import { describe, expect, it } from 'vitest';
import { attemptText, detailParts, formatBytes, formatMs, queuedMs } from './describe';
import { job } from './testUtils';

describe('describe', () => {
  it('formats durations and sizes', () => {
    expect(formatMs(420)).toBe('420 ms');
    expect(formatMs(1500)).toBe('1.5 s');
    expect(formatMs(42_000)).toBe('42 s');
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
  });

  it('queued time is startedAt - createdAt', () => {
    expect(queuedMs(job())).toBeNull();
    expect(queuedMs(job({ startedAt: '2026-01-01T00:00:02.500Z' }))).toBe(2500);
  });

  it('shows the attempt only after a retry or a failure', () => {
    expect(attemptText(job({ attempt: 1, state: 'rendering' }))).toBeNull();
    expect(attemptText(job({ attempt: 2, state: 'rendering' }))).toBe('attempt 2 of 3');
    expect(attemptText(job({ attempt: 3, state: 'failed' }))).toBe('attempt 3 of 3');
  });

  it('a finished job lists timings, pages and size; a cached one says so', () => {
    const done = job({
      state: 'done',
      attempt: 1,
      startedAt: '2026-01-01T00:00:00.200Z',
      renderMs: 850,
      pages: 3,
      bytes: 51_200,
    });
    expect(detailParts(done)).toEqual(['queued 200 ms', 'rendered in 850 ms', '3 pages', '50 KB']);
    expect(detailParts({ ...done, cached: true, renderMs: null, pages: 1 })).toEqual(['queued 200 ms', 'from cache', '1 page', '50 KB']);
  });
});

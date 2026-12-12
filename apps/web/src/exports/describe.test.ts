import { describe, expect, it } from 'vitest';
import { announcement, attemptText, detailParts, formatBytes, formatMs, queuedMs, revisionLabel } from './describe';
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

  it('announces a real state change once, with the document title', () => {
    const title = 'SSO onboarding';
    const queued = job({ state: 'queued' });
    const rendering = job({ state: 'rendering', attempt: 1 });
    const done = job({ state: 'done', attempt: 1 });
    expect(announcement(null, queued, title)).toBe('PDF queued: SSO onboarding');
    expect(announcement(queued, rendering, title)).toBe('Rendering PDF: SSO onboarding');
    expect(announcement(rendering, done, title)).toBeNull(); // the export toast says "ready" once
    expect(announcement(rendering, job({ state: 'failed', attempt: 3 }), title)).toBe('PDF failed: SSO onboarding');
    expect(announcement(queued, job({ state: 'canceled' }), title)).toBe('PDF canceled: SSO onboarding');
    expect(announcement(queued, queued)).toBeNull();
  });

  it('is silent for repeats, progress-style refreshes and history that was already finished', () => {
    const rendering = job({ state: 'rendering', attempt: 1 });
    expect(announcement(rendering, { ...rendering, startedAt: '2026-01-01T00:00:01.000Z' })).toBeNull();
    expect(announcement(null, job({ state: 'done' }))).toBeNull();
    expect(announcement(undefined, job({ state: 'failed' }))).toBeNull();
    expect(announcement(job({ state: 'done' }), job({ state: 'done', cached: true }))).toBeNull();
  });

  it('names the frozen revision briefly', () => {
    expect(revisionLabel('0123456789abcdef')).toBe('revision 0123456');
    expect(revisionLabel('v12')).toBe('revision v12');
    expect(revisionLabel('  ')).toBeNull();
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

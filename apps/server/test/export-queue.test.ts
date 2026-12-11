/**
 * ExportQueue against the in-memory ports and a real clock, with millisecond timings.
 * No fake timers: the queue's own setTimeout (retry wake-up, deadline) is part of what is tested.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cryptoIds, systemClock } from '../src/adapters/system.js';
import type { Job, RenderInput } from '../src/ports.js';
import { DomainError } from '../src/services/errors.js';
import { ExportQueue, readableError, type ExportQueueOptions } from '../src/services/export-queue.js';
import { FakeRenderer, keyFor, MemoryEventStream, MemoryExportFiles, MemoryJobStore } from './fakes/index.js';

const INPUT: RenderInput = {
  docId: 'doc-a',
  markdown: '# Title\n\nBody',
  images: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  options: { pageSize: 'A4' },
};

const FAIL_LINE = 'Target page, context or browser has been closed';

interface Rig {
  store: MemoryJobStore;
  files: MemoryExportFiles;
  events: MemoryEventStream;
  renderer: FakeRenderer;
  queue: ExportQueue;
  logs: string[];
  loads: number[];
}

const queues: ExportQueue[] = [];

function makeRig(
  options: ExportQueueOptions = {},
  parts: Partial<Pick<Rig, 'store' | 'files' | 'events' | 'renderer'>> & {
    loadInput?: (versionId: string) => RenderInput | Promise<RenderInput>;
  } = {},
): Rig {
  const store = parts.store ?? new MemoryJobStore();
  const files = parts.files ?? new MemoryExportFiles();
  const events = parts.events ?? new MemoryEventStream();
  const renderer = parts.renderer ?? new FakeRenderer();
  const logs: string[] = [];
  const loads: number[] = [];
  const queue = new ExportQueue({
    store, files, events, renderer, clock: systemClock, ids: cryptoIds,
    loadInput: (versionId) => {
      loads.push(Date.now());
      return parts.loadInput ? parts.loadInput(versionId) : INPUT;
    },
    log: (message) => logs.push(message),
  }, { backoffMs: () => 10, timeoutMs: 200, ...options });
  queues.push(queue);
  return { store, files, events, renderer, queue, logs, loads };
}

afterEach(async () => {
  await Promise.all(queues.splice(0).map((q) => q.stop()));
});

let keySeq = 0;
// Cache keys are sha256 hex like the real ones (FsExportFiles rejects anything else, and so does the fake).
const request = (over: Partial<{ cacheKey: string; force: boolean; docId: string }> = {}) => ({
  docId: 'doc-a', versionId: 'ver-1', cacheKey: keyFor(`key-${keySeq++}`), force: false, ...over,
});

// Below vitest's 5 s test timeout, so a stuck wait fails with its own expectation diff, not "Test timed out".
const waitFor = <T>(fn: () => T, timeout = 3000): Promise<T> => vi.waitFor(fn, { timeout, interval: 5 });

/** Wait until the renderer has been entered `n` times. The count only grows, so it cannot be missed. */
const waitRenders = (rig: Rig, n: number): Promise<void> =>
  waitFor(() => expect(rig.renderer.calls.length).toBeGreaterThanOrEqual(n)).then(() => undefined);

const waitState = (rig: Rig, jobId: string, state: Job['state']): Promise<Job> =>
  waitFor(() => {
    const job = rig.store.get(jobId);
    expect(job?.state).toBe(state);
    return job as Job;
  });

const statesOf = (rig: Rig, jobId: string): string[] =>
  rig.events.history.filter((e) => e.job.id === jobId).map((e) => e.job.state);

describe('ExportQueue concurrency', () => {
  it('never renders more than `concurrency` jobs at once and finishes them all', async () => {
    const rig = makeRig({ concurrency: 3 }, { renderer: new FakeRenderer(30) });
    rig.queue.start();
    const jobs: Job[] = [];
    for (let i = 0; i < 10; i++) jobs.push(await rig.queue.enqueue(request({ force: true })));
    await waitFor(() => expect(rig.store.recent(20).filter((j) => j.state === 'done')).toHaveLength(10));
    expect(rig.renderer.peakActive).toBe(3);
    expect(rig.renderer.calls).toHaveLength(10);
    expect(rig.files.writes).toBe(10);
    for (const job of jobs) expect(rig.store.get(job.id)).toMatchObject({ state: 'done', attempt: 1, error: null, cached: false });
  });

  it('runs one at a time with concurrency 1', async () => {
    const rig = makeRig({ concurrency: 1 }, { renderer: new FakeRenderer(10) });
    rig.queue.start();
    for (let i = 0; i < 4; i++) await rig.queue.enqueue(request({ force: true }));
    await waitFor(() => expect(rig.store.counts()).toEqual({ queued: 0, rendering: 0 }));
    expect(rig.renderer.peakActive).toBe(1);
    expect(rig.renderer.calls).toHaveLength(4);
  });

  it('rejects a concurrency below 1', () => {
    expect(() => makeRig({ concurrency: 0 })).toThrow(/concurrency/);
  });

  it('serves jobs oldest first', async () => {
    const rig = makeRig({ concurrency: 1 }, { renderer: new FakeRenderer(5) });
    const a = await rig.queue.enqueue(request({ docId: 'first' }));
    const b = await rig.queue.enqueue(request({ docId: 'second' }));
    const c = await rig.queue.enqueue(request({ docId: 'third' }));
    rig.queue.start();
    await waitState(rig, c.id, 'done');
    const startedOrder = [a, b, c].map((j) => rig.store.get(j.id)!.startedAt!);
    expect([...startedOrder].sort()).toEqual(startedOrder);
  });
});

describe('ExportQueue start and stats', () => {
  it('does not start any job before start()', async () => {
    const rig = makeRig();
    const job = await rig.queue.enqueue(request());
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(rig.renderer.calls).toHaveLength(0);
    expect(rig.store.get(job.id)).toMatchObject({ state: 'queued', attempt: 0 });
    rig.queue.start();
    await waitState(rig, job.id, 'done');
    expect(rig.renderer.calls).toHaveLength(1);
  });

  it('calling start() twice does not run anything twice', async () => {
    const rig = makeRig();
    const job = await rig.queue.enqueue(request());
    rig.queue.start();
    rig.queue.start();
    await waitState(rig, job.id, 'done');
    expect(rig.renderer.calls).toHaveLength(1);
  });

  it('reports queued, running and its limits', async () => {
    const rig = makeRig({ concurrency: 2, maxQueued: 7 }, { renderer: new FakeRenderer(60) });
    for (let i = 0; i < 5; i++) await rig.queue.enqueue(request({ force: true }));
    expect(rig.queue.stats()).toEqual({ queued: 5, running: 0, concurrency: 2, maxQueued: 7 });
    rig.queue.start();
    expect(rig.queue.stats()).toEqual({ queued: 3, running: 2, concurrency: 2, maxQueued: 7 });
    await waitFor(() => expect(rig.queue.stats()).toMatchObject({ queued: 0, running: 0 }));
  });

  it('delegates get and recent to the store', async () => {
    const rig = makeRig();
    const a = await rig.queue.enqueue(request({ docId: 'doc-a' }));
    const b = await rig.queue.enqueue(request({ docId: 'doc-b' }));
    expect(rig.queue.get(a.id)).toEqual(a);
    expect(rig.queue.get('nope')).toBeUndefined();
    expect(rig.queue.recent(10).map((j) => j.id)).toEqual([b.id, a.id]);
    expect(rig.queue.recent(10, 'doc-a').map((j) => j.id)).toEqual([a.id]);
  });
});

describe('ExportQueue dedupe and cache', () => {
  it('returns the same job for the same cache key while it is queued or rendering', async () => {
    const renderer = new FakeRenderer();
    const release = renderer.hold();
    const rig = makeRig({}, { renderer });
    const key = keyFor('same-key');
    const first = await rig.queue.enqueue(request({ cacheKey: key }));
    const whileQueued = await rig.queue.enqueue(request({ cacheKey: key }));
    expect(whileQueued.id).toBe(first.id);
    rig.queue.start();
    await waitRenders(rig, 1);
    expect(rig.store.get(first.id)?.state).toBe('rendering');
    const whileRendering = await rig.queue.enqueue(request({ cacheKey: key }));
    expect(whileRendering.id).toBe(first.id);
    release();
    await waitState(rig, first.id, 'done');
    expect(rig.store.recent(10).filter((j) => j.cacheKey === key)).toHaveLength(1);
    expect(rig.renderer.calls).toHaveLength(1);
  });

  it('does not dedupe different cache keys', async () => {
    const rig = makeRig();
    const a = await rig.queue.enqueue(request({ cacheKey: keyFor('k-a') }));
    const b = await rig.queue.enqueue(request({ cacheKey: keyFor('k-b') }));
    expect(a.id).not.toBe(b.id);
  });

  it('answers a repeat request from the cache: a new done job, cached, no render, result copied', async () => {
    const rig = makeRig();
    rig.queue.start();
    const key = keyFor('cached-key');
    const first = await rig.queue.enqueue(request({ cacheKey: key }));
    const done = await waitState(rig, first.id, 'done');
    expect(rig.renderer.calls).toHaveLength(1);

    const second = await rig.queue.enqueue(request({ cacheKey: key }));
    expect(second.id).not.toBe(first.id);
    expect(second).toMatchObject({
      state: 'done', cached: true, attempt: 0, error: null, renderMs: null,
      pages: done.pages, bytes: done.bytes, pdfSha: done.pdfSha, cacheKey: key,
    });
    expect(second.finishedAt).not.toBeNull();
    expect(rig.store.get(second.id)).toEqual(second);
    expect(rig.renderer.calls).toHaveLength(1);
    expect(rig.files.writes).toBe(1);
    // The cache hit is announced like any other job change.
    expect(statesOf(rig, second.id)).toEqual(['done']);
    // A third request still resolves to a cache hit (cached jobs count as done).
    const third = await rig.queue.enqueue(request({ cacheKey: key }));
    expect(third).toMatchObject({ cached: true, state: 'done', pdfSha: done.pdfSha });
    expect(rig.renderer.calls).toHaveLength(1);
  });

  it('renders again when the cached PDF file is gone', async () => {
    const rig = makeRig();
    rig.queue.start();
    const key = keyFor('gone');
    const first = await rig.queue.enqueue(request({ cacheKey: key }));
    await waitState(rig, first.id, 'done');
    rig.files.files.delete(key);
    const second = await rig.queue.enqueue(request({ cacheKey: key }));
    expect(second.cached).toBe(false);
    await waitState(rig, second.id, 'done');
    expect(rig.renderer.calls).toHaveLength(2);
    expect(rig.files.files.has(key)).toBe(true);
  });

  it('does not treat a failed job as a cache entry', async () => {
    const rig = makeRig({ maxAttempts: 1 });
    rig.renderer.plan.push('fail');
    rig.queue.start();
    const first = await rig.queue.enqueue(request({ cacheKey: keyFor('flaky') }));
    await waitState(rig, first.id, 'failed');
    const second = await rig.queue.enqueue(request({ cacheKey: keyFor('flaky') }));
    expect(second.id).not.toBe(first.id);
    expect(second.cached).toBe(false);
    await waitState(rig, second.id, 'done');
  });

  it('force skips the in-flight dedupe', async () => {
    const rig = makeRig({}, { renderer: new FakeRenderer(40) });
    const first = await rig.queue.enqueue(request({ cacheKey: keyFor('f') }));
    const forced = await rig.queue.enqueue(request({ cacheKey: keyFor('f'), force: true }));
    expect(forced.id).not.toBe(first.id);
    rig.queue.start();
    await waitState(rig, first.id, 'done');
    await waitState(rig, forced.id, 'done');
    expect(rig.renderer.calls).toHaveLength(2);
  });

  it('force skips the cache and renders again', async () => {
    const rig = makeRig();
    rig.queue.start();
    const first = await rig.queue.enqueue(request({ cacheKey: keyFor('f2') }));
    await waitState(rig, first.id, 'done');
    const forced = await rig.queue.enqueue(request({ cacheKey: keyFor('f2'), force: true }));
    expect(forced.id).not.toBe(first.id);
    expect(forced.cached).toBe(false);
    // Not a cache hit: it is a fresh job (the enqueue snapshot is pre-pump, so check the live row).
    expect(rig.store.get(forced.id)?.cached).toBe(false);
    const done = await waitState(rig, forced.id, 'done');
    expect(done.cached).toBe(false);
    expect(done.attempt).toBe(1);
    expect(rig.renderer.calls).toHaveLength(2);
    expect(rig.files.writes).toBe(2);
  });
});

describe('ExportQueue limits', () => {
  it('throws DomainError queue_full when the queued count reaches maxQueued', async () => {
    const rig = makeRig({ maxQueued: 2 }); // never started, so jobs stay queued
    await rig.queue.enqueue(request());
    await rig.queue.enqueue(request());
    const error = await rig.queue.enqueue(request()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DomainError);
    expect(error).toMatchObject({ code: 'queue_full' });
    expect(rig.store.counts().queued).toBe(2);
  });

  it('still dedupes onto an existing job when the queue is full', async () => {
    const rig = makeRig({ maxQueued: 1 });
    const dup = keyFor('dup');
    const first = await rig.queue.enqueue(request({ cacheKey: dup }));
    await expect(rig.queue.enqueue(request({ cacheKey: keyFor('other') }))).rejects.toMatchObject({ code: 'queue_full' });
    expect((await rig.queue.enqueue(request({ cacheKey: dup }))).id).toBe(first.id);
    await expect(rig.queue.enqueue(request({ cacheKey: dup, force: true }))).rejects.toMatchObject({ code: 'queue_full' });
  });

  it('accepts new jobs again once the queue drains', async () => {
    const rig = makeRig({ maxQueued: 1, concurrency: 1 });
    const first = await rig.queue.enqueue(request());
    await expect(rig.queue.enqueue(request())).rejects.toMatchObject({ code: 'queue_full' });
    rig.queue.start();
    await waitState(rig, first.id, 'done');
    const next = await rig.queue.enqueue(request());
    await waitState(rig, next.id, 'done');
  });

  it('does not count rendering jobs against maxQueued', async () => {
    const renderer = new FakeRenderer();
    const release = renderer.hold();
    const rig = makeRig({ maxQueued: 1, concurrency: 1 }, { renderer });
    rig.queue.start();
    const running = await rig.queue.enqueue(request());
    await waitRenders(rig, 1);
    expect(rig.store.get(running.id)?.state).toBe('rendering');
    const waiting = await rig.queue.enqueue(request());
    // The only slot is held by the first job, so the second really waits (live row, not the enqueue snapshot).
    expect(rig.store.get(waiting.id)?.state).toBe('queued');
    await expect(rig.queue.enqueue(request())).rejects.toMatchObject({ code: 'queue_full' });
    release();
  });
});

describe('ExportQueue retries', () => {
  it('retries a failed attempt and then succeeds, clearing the error', async () => {
    const rig = makeRig();
    rig.renderer.plan.push('fail');
    rig.queue.start();
    const job = await rig.queue.enqueue(request());
    const done = await waitState(rig, job.id, 'done');
    expect(done).toMatchObject({ attempt: 2, error: null, maxAttempts: 3 });
    expect(rig.renderer.calls).toHaveLength(2);
    // The retry itself was announced with the readable error.
    const retried = rig.events.history.find((e) => e.job.id === job.id && e.job.state === 'queued' && e.job.error);
    expect(retried?.job.error).toBe(FAIL_LINE);
    expect(statesOf(rig, job.id)).toEqual(['queued', 'rendering', 'queued', 'rendering', 'done']);
    expect(rig.logs.some((m) => m.includes('retrying') && m.includes(FAIL_LINE))).toBe(true);
  });

  it('waits for the backoff before the next attempt', async () => {
    const rig = makeRig({ backoffMs: () => 150 });
    rig.renderer.plan.push('fail');
    rig.queue.start();
    const job = await rig.queue.enqueue(request());
    await waitState(rig, job.id, 'done');
    expect(rig.loads).toHaveLength(2);
    // loadInput runs at the start of each attempt; the gap covers the failed render plus the backoff.
    expect(rig.loads[1]! - rig.loads[0]!).toBeGreaterThanOrEqual(145);
  });

  it('passes the failed attempt number to backoffMs', async () => {
    const seen: number[] = [];
    const rig = makeRig({ backoffMs: (attempt) => { seen.push(attempt); return 5; } });
    rig.renderer.plan.push('fail', 'fail');
    rig.queue.start();
    const job = await rig.queue.enqueue(request());
    await waitState(rig, job.id, 'done');
    expect(seen).toEqual([1, 2]);
  });

  it('fails for good after maxAttempts failures with the first line of the error', async () => {
    const rig = makeRig();
    rig.renderer.plan.push('fail', 'fail', 'fail');
    rig.queue.start();
    const job = await rig.queue.enqueue(request());
    const failed = await waitState(rig, job.id, 'failed');
    expect(failed).toMatchObject({ attempt: 3, maxAttempts: 3, error: FAIL_LINE, cached: false });
    expect(failed.finishedAt).not.toBeNull();
    expect(failed.pages).toBeNull();
    expect(rig.renderer.calls).toHaveLength(3);
    expect(rig.files.writes).toBe(0);
    expect(rig.logs.some((m) => m.includes('failed after 3 attempts'))).toBe(true);
    expect(statesOf(rig, job.id).at(-1)).toBe('failed');
    // The slot is free again.
    expect(rig.queue.stats().running).toBe(0);
  });

  it('honours a custom maxAttempts', async () => {
    const rig = makeRig({ maxAttempts: 1 });
    rig.renderer.plan.push('fail');
    rig.queue.start();
    const job = await rig.queue.enqueue(request());
    expect(job.maxAttempts).toBe(1);
    expect(await waitState(rig, job.id, 'failed')).toMatchObject({ attempt: 1 });
    expect(rig.renderer.calls).toHaveLength(1);
  });

  it('fails an attempt that does not finish in time, then retries it', async () => {
    const rig = makeRig({ timeoutMs: 100 });
    rig.renderer.plan.push('hang');
    rig.queue.start();
    const job = await rig.queue.enqueue(request());
    const timedOut = await waitFor(() => {
      const event = rig.events.history.find((e) => e.job.id === job.id && e.job.state === 'queued' && e.job.error);
      expect(event).toBeDefined();
      return event!.job;
    });
    expect(timedOut.error).toMatch(/^Render did not finish within /);
    expect(timedOut.attempt).toBe(1);
    const done = await waitState(rig, job.id, 'done');
    expect(done).toMatchObject({ attempt: 2, error: null });
  });

  it('fails a job whose every attempt hangs, with the timeout message', async () => {
    const rig = makeRig({ timeoutMs: 60 });
    rig.renderer.plan.push('hang', 'hang', 'hang');
    rig.queue.start();
    const job = await rig.queue.enqueue(request());
    const failed = await waitState(rig, job.id, 'failed');
    expect(failed.attempt).toBe(3);
    expect(failed.error).toMatch(/^Render did not finish within /);
  });

  it('frees the slot of a hung attempt so other jobs proceed', async () => {
    const rig = makeRig({ concurrency: 1, timeoutMs: 60, maxAttempts: 1 });
    rig.renderer.plan.push('hang');
    rig.queue.start();
    const hung = await rig.queue.enqueue(request());
    const next = await rig.queue.enqueue(request());
    await waitState(rig, hung.id, 'failed');
    await waitState(rig, next.id, 'done');
  });

  it('treats an input that cannot be loaded as a failed attempt, never calling the renderer', async () => {
    const rig = makeRig({}, {
      loadInput: () => { throw new Error('Image "a.png" changed or was removed after the export was requested\nstack...'); },
    });
    rig.queue.start();
    const job = await rig.queue.enqueue(request());
    const failed = await waitState(rig, job.id, 'failed');
    expect(failed.error).toBe('Image "a.png" changed or was removed after the export was requested');
    expect(failed.attempt).toBe(3);
    expect(rig.renderer.calls).toHaveLength(0);
  });

  it('supports an async loadInput and hands its input to the renderer', async () => {
    const rig = makeRig({}, {
      loadInput: async (versionId) => ({ ...INPUT, markdown: `loaded for ${versionId}` }),
    });
    rig.queue.start();
    const job = await rig.queue.enqueue(request({ cacheKey: keyFor('async') }));
    await waitState(rig, job.id, 'done');
    expect(rig.renderer.calls[0]?.markdown).toBe('loaded for ver-1');
  });

  it('writes the PDF under the cache key and records its size, hash and render time', async () => {
    const rig = makeRig({}, { renderer: new FakeRenderer(30) });
    rig.queue.start();
    const key = keyFor('file-key');
    const job = await rig.queue.enqueue(request({ cacheKey: key }));
    const done = await waitState(rig, job.id, 'done');
    const bytes = rig.files.files.get(key);
    expect(bytes).toBeDefined();
    expect(done.bytes).toBe(bytes!.length);
    expect(done.pages).toBe(1);
    const { createHash } = await import('node:crypto');
    expect(done.pdfSha).toBe(createHash('sha256').update(bytes!).digest('hex'));
    // The fake render takes 30 ms; allow timer slack but prove the time is measured, not defaulted to 0.
    expect(done.renderMs).toBeGreaterThanOrEqual(20);
  });
});

describe('ExportQueue restart and stop', () => {
  it('renders a job that a dead process left rendering, once started', async () => {
    const store = new MemoryJobStore();
    store.insert({ id: 'orphan', docId: 'doc-a', versionId: 'ver-1', cacheKey: keyFor('orphan-key'), maxAttempts: 3, createdAt: new Date().toISOString() });
    expect(store.claimNext(new Date().toISOString())?.state).toBe('rendering');
    const rig = makeRig({}, { store });
    expect(store.get('orphan')?.state).toBe('rendering');
    expect(rig.renderer.calls).toHaveLength(0);
    rig.queue.start();
    const done = await waitState(rig, 'orphan', 'done');
    expect(done.attempt).toBe(2);
    expect(rig.renderer.calls).toHaveLength(1);
    expect(rig.logs.some((m) => m.includes('Requeued 1'))).toBe(true);
  });

  it('does not count a requeued orphan against the queued limit before start', async () => {
    const store = new MemoryJobStore();
    const now = new Date().toISOString();
    store.insert({ id: 'o1', docId: 'doc-a', versionId: 'v', cacheKey: keyFor('o1'), maxAttempts: 3, createdAt: now });
    store.claimNext(now);
    const rig = makeRig({ maxQueued: 1 }, { store });
    // Still rendering in the store, so a fresh job fits.
    await expect(rig.queue.enqueue(request())).resolves.toMatchObject({ state: 'queued' });
  });

  it('stop() resolves, and a job whose render finishes afterwards leaves the store untouched', async () => {
    const renderer = new FakeRenderer(5);
    const release = renderer.hold();
    const rig = makeRig({}, { renderer });
    rig.queue.start();
    const job = await rig.queue.enqueue(request({ cacheKey: keyFor('stopping') }));
    await waitRenders(rig, 1);
    const before = rig.store.get(job.id);
    expect(before?.state).toBe('rendering');
    const eventsBefore = rig.events.history.length;
    await expect(rig.queue.stop()).resolves.toBeUndefined();
    // Let the abandoned render run to its end; nothing it does may reach the store or the stream.
    release();
    await waitFor(() => expect(rig.renderer.active).toBe(0));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(rig.store.get(job.id)).toEqual(before);
    expect(rig.store.get(job.id)?.state).toBe('rendering');
    expect(rig.events.history).toHaveLength(eventsBefore);
    expect(rig.queue.stats().running).toBe(0);
  });

  it('stop() does not wait for a render that never ends', async () => {
    const rig = makeRig({ timeoutMs: 5000 });
    rig.renderer.plan.push('hang');
    rig.queue.start();
    const job = await rig.queue.enqueue(request());
    await waitRenders(rig, 1);
    const started = Date.now();
    await rig.queue.stop();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(rig.store.get(job.id)?.state).toBe('rendering');
  });

  it('a failing attempt that settles after stop() does not retry or fail the job either', async () => {
    const renderer = new FakeRenderer(5);
    const release = renderer.hold();
    const rig = makeRig({}, { renderer });
    rig.renderer.plan.push('fail');
    rig.queue.start();
    const job = await rig.queue.enqueue(request());
    await waitRenders(rig, 1);
    expect(rig.store.get(job.id)?.state).toBe('rendering');
    await rig.queue.stop();
    release();
    await waitFor(() => expect(rig.renderer.active).toBe(0));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(rig.store.get(job.id)).toMatchObject({ state: 'rendering', error: null, attempt: 1 });
    expect(rig.logs.filter((m) => m.includes('failed'))).toEqual([]);
  });

  it('the interrupted job is picked up by the next queue on the same store', async () => {
    const store = new MemoryJobStore();
    const files = new MemoryExportFiles();
    const renderer = new FakeRenderer(5);
    renderer.hold(); // never released: the first process "dies" mid-render
    const first = makeRig({}, { store, files, renderer });
    first.queue.start();
    const key = keyFor('resume');
    const job = await first.queue.enqueue(request({ cacheKey: key }));
    await waitRenders(first, 1);
    expect(store.get(job.id)?.state).toBe('rendering');
    await first.queue.stop();
    const second = makeRig({}, { store, files });
    second.queue.start();
    const done = await waitState(second, job.id, 'done');
    expect(done.attempt).toBe(2);
    expect(files.files.has(key)).toBe(true);
  });

  it('stop() does not start queued jobs and rejects new enqueues', async () => {
    const renderer = new FakeRenderer(5);
    renderer.hold();
    const rig = makeRig({ concurrency: 1 }, { renderer });
    rig.queue.start();
    const running = await rig.queue.enqueue(request());
    const waiting = await rig.queue.enqueue(request());
    await waitRenders(rig, 1);
    expect(rig.store.get(running.id)?.state).toBe('rendering');
    await rig.queue.stop();
    expect(rig.store.get(waiting.id)?.state).toBe('queued');
    expect(rig.renderer.calls).toHaveLength(1);
    await expect(rig.queue.enqueue(request())).rejects.toThrow(/stopped/);
  });

  it('stop() on an idle, never-started queue resolves', async () => {
    const rig = makeRig();
    await expect(rig.queue.stop()).resolves.toBeUndefined();
  });

  it('stop() clears the pending retry wake-up timer', async () => {
    // pump() returns early once stopped, so a leftover timer is invisible in the store; pin the
    // clearTimeout call itself. The wake-up is the only timer with a delay near the backoff.
    const backoff = 777;
    const realSetTimeout = globalThis.setTimeout;
    const wakeUps: unknown[] = [];
    const setSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number, ...args: unknown[]) => {
      const handle = realSetTimeout(fn, ms, ...args);
      if (typeof ms === 'number' && ms > 500 && ms <= backoff) wakeUps.push(handle);
      return handle;
    }) as typeof setTimeout);
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    try {
      const rig = makeRig({ backoffMs: () => backoff });
      rig.renderer.plan.push('fail');
      rig.queue.start();
      const job = await rig.queue.enqueue(request());
      await waitFor(() => expect(wakeUps).toHaveLength(1));
      expect(rig.store.get(job.id)).toMatchObject({ state: 'queued', attempt: 1 });
      await rig.queue.stop();
      expect(clearSpy.mock.calls.map(([handle]) => handle)).toContain(wakeUps[0]);
      expect(rig.renderer.calls).toHaveLength(1);
    } finally {
      setSpy.mockRestore();
      clearSpy.mockRestore();
    }
  });
});

describe('ExportQueue events', () => {
  it('emits queued, rendering, done in order for one job, each a snapshot of that moment', async () => {
    const rig = makeRig();
    const seen: Job[] = [];
    rig.events.subscribe((event) => seen.push(event.job));
    rig.queue.start();
    const job = await rig.queue.enqueue(request());
    await waitState(rig, job.id, 'done');
    expect(statesOf(rig, job.id)).toEqual(['queued', 'rendering', 'done']);
    expect(seen.map((j) => j.state)).toEqual(['queued', 'rendering', 'done']);
    expect(seen.map((j) => j.attempt)).toEqual([0, 1, 1]);
    expect(seen[0]!.id).toBe(job.id);
    expect(seen[2]).toMatchObject({ pages: 1, error: null });
    expect(rig.events.history.every((e) => e.type === 'job')).toBe(true);
  });

  it('emits queued, rendering, failed for a job that fails for good (single attempt)', async () => {
    const rig = makeRig({ maxAttempts: 1 });
    rig.renderer.plan.push('fail');
    rig.queue.start();
    const job = await rig.queue.enqueue(request());
    await waitState(rig, job.id, 'failed');
    expect(statesOf(rig, job.id)).toEqual(['queued', 'rendering', 'failed']);
  });

  it('a throwing listener does not break the queue', async () => {
    const rig = makeRig();
    rig.events.subscribe(() => { throw new Error('closed socket'); });
    rig.queue.start();
    const job = await rig.queue.enqueue(request());
    await waitState(rig, job.id, 'done');
    expect(statesOf(rig, job.id)).toEqual(['queued', 'rendering', 'done']);
  });
});

describe('readableError', () => {
  it('takes the first non-empty line, trimmed', () => {
    expect(readableError(new Error(`\n  \n  ${FAIL_LINE}  \nBrowser logs:\n  lots of text`))).toBe(FAIL_LINE);
    expect(readableError(new Error('one\ntwo'))).toBe('one');
  });

  it('caps a long line at 300 characters, ending in an ellipsis', () => {
    const out = readableError(new Error('x'.repeat(500)));
    expect(out).toHaveLength(300);
    expect(out.endsWith('...')).toBe(true);
    expect(out.slice(0, 297)).toBe('x'.repeat(297));
  });

  it('leaves a line of exactly 300 characters alone and caps 301', () => {
    expect(readableError(new Error('y'.repeat(300)))).toBe('y'.repeat(300));
    expect(readableError(new Error('y'.repeat(301)))).toHaveLength(300);
  });

  it('accepts non-Error values and empty messages', () => {
    expect(readableError('plain string')).toBe('plain string');
    expect(readableError(42)).toBe('42');
    expect(readableError(new Error(''))).toBe('Unknown error');
    expect(readableError(new Error('  \n \n'))).toBe('Unknown error');
  });
});

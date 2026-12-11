/**
 * ExportQueue against the in-memory ports and a real clock, with millisecond timings.
 * No fake timers: the queue's own setTimeout (retry wake-up, deadline) is part of what is tested.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cryptoIds, systemClock } from '../src/adapters/system.js';
import type { Job, RenderInput } from '../src/ports.js';
import { DomainError } from '../src/services/errors.js';
import { ExportQueue, readableError, type ExportQueueOptions } from '../src/services/export-queue.js';
import { FakeRenderer, MemoryEventStream, MemoryExportFiles, MemoryJobStore } from './fakes/index.js';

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
const request = (over: Partial<{ cacheKey: string; force: boolean; docId: string }> = {}) => ({
  docId: 'doc-a', versionId: 'ver-1', cacheKey: `key-${keySeq++}`, force: false, ...over,
});

const waitFor = <T>(fn: () => T, timeout = 5000): Promise<T> => vi.waitFor(fn, { timeout, interval: 5 });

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
    const rig = makeRig({}, { renderer: new FakeRenderer(60) });
    const key = 'same-key';
    const first = await rig.queue.enqueue(request({ cacheKey: key }));
    const whileQueued = await rig.queue.enqueue(request({ cacheKey: key }));
    expect(whileQueued.id).toBe(first.id);
    rig.queue.start();
    await waitState(rig, first.id, 'rendering');
    const whileRendering = await rig.queue.enqueue(request({ cacheKey: key }));
    expect(whileRendering.id).toBe(first.id);
    await waitState(rig, first.id, 'done');
    expect(rig.store.recent(10).filter((j) => j.cacheKey === key)).toHaveLength(1);
    expect(rig.renderer.calls).toHaveLength(1);
  });

  it('does not dedupe different cache keys', async () => {
    const rig = makeRig();
    const a = await rig.queue.enqueue(request({ cacheKey: 'k-a' }));
    const b = await rig.queue.enqueue(request({ cacheKey: 'k-b' }));
    expect(a.id).not.toBe(b.id);
  });

  it('answers a repeat request from the cache: a new done job, cached, no render, result copied', async () => {
    const rig = makeRig();
    rig.queue.start();
    const key = 'cached-key';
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
    const first = await rig.queue.enqueue(request({ cacheKey: 'gone' }));
    await waitState(rig, first.id, 'done');
    rig.files.files.delete('gone');
    const second = await rig.queue.enqueue(request({ cacheKey: 'gone' }));
    expect(second.cached).toBe(false);
    await waitState(rig, second.id, 'done');
    expect(rig.renderer.calls).toHaveLength(2);
    expect(rig.files.files.has('gone')).toBe(true);
  });

  it('does not treat a failed job as a cache entry', async () => {
    const rig = makeRig({ maxAttempts: 1 });
    rig.renderer.plan.push('fail');
    rig.queue.start();
    const first = await rig.queue.enqueue(request({ cacheKey: 'flaky' }));
    await waitState(rig, first.id, 'failed');
    const second = await rig.queue.enqueue(request({ cacheKey: 'flaky' }));
    expect(second.id).not.toBe(first.id);
    expect(second.cached).toBe(false);
    await waitState(rig, second.id, 'done');
  });

  it('force skips the in-flight dedupe', async () => {
    const rig = makeRig({}, { renderer: new FakeRenderer(40) });
    const first = await rig.queue.enqueue(request({ cacheKey: 'f' }));
    const forced = await rig.queue.enqueue(request({ cacheKey: 'f', force: true }));
    expect(forced.id).not.toBe(first.id);
    rig.queue.start();
    await waitState(rig, first.id, 'done');
    await waitState(rig, forced.id, 'done');
    expect(rig.renderer.calls).toHaveLength(2);
  });

  it('force skips the cache and renders again', async () => {
    const rig = makeRig();
    rig.queue.start();
    const first = await rig.queue.enqueue(request({ cacheKey: 'f2' }));
    await waitState(rig, first.id, 'done');
    const forced = await rig.queue.enqueue(request({ cacheKey: 'f2', force: true }));
    expect(forced.cached).toBe(false);
    expect(forced.state).toBe('queued');
    const done = await waitState(rig, forced.id, 'done');
    expect(done.cached).toBe(false);
    expect(done.renderMs).not.toBeNull();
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
    const first = await rig.queue.enqueue(request({ cacheKey: 'dup' }));
    await expect(rig.queue.enqueue(request({ cacheKey: 'other' }))).rejects.toMatchObject({ code: 'queue_full' });
    expect((await rig.queue.enqueue(request({ cacheKey: 'dup' }))).id).toBe(first.id);
    await expect(rig.queue.enqueue(request({ cacheKey: 'dup', force: true }))).rejects.toMatchObject({ code: 'queue_full' });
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
    const rig = makeRig({ maxQueued: 1, concurrency: 1 }, { renderer: new FakeRenderer(80) });
    rig.queue.start();
    const running = await rig.queue.enqueue(request());
    await waitState(rig, running.id, 'rendering');
    const waiting = await rig.queue.enqueue(request());
    expect(waiting.state).toBe('queued');
    await expect(rig.queue.enqueue(request())).rejects.toMatchObject({ code: 'queue_full' });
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
    const job = await rig.queue.enqueue(request({ cacheKey: 'async' }));
    await waitState(rig, job.id, 'done');
    expect(rig.renderer.calls[0]?.markdown).toBe('loaded for ver-1');
  });

  it('writes the PDF under the cache key and records its size and hash', async () => {
    const rig = makeRig();
    rig.queue.start();
    const job = await rig.queue.enqueue(request({ cacheKey: 'file-key' }));
    const done = await waitState(rig, job.id, 'done');
    const bytes = rig.files.files.get('file-key');
    expect(bytes).toBeDefined();
    expect(done.bytes).toBe(bytes!.length);
    expect(done.pages).toBe(1);
    const { createHash } = await import('node:crypto');
    expect(done.pdfSha).toBe(createHash('sha256').update(bytes!).digest('hex'));
    expect(done.renderMs).toBeGreaterThanOrEqual(0);
  });
});

describe('ExportQueue restart and stop', () => {
  it('renders a job that a dead process left rendering, once started', async () => {
    const store = new MemoryJobStore();
    store.insert({ id: 'orphan', docId: 'doc-a', versionId: 'ver-1', cacheKey: 'orphan-key', maxAttempts: 3, createdAt: new Date().toISOString() });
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
    store.insert({ id: 'o1', docId: 'doc-a', versionId: 'v', cacheKey: 'o1', maxAttempts: 3, createdAt: now });
    store.claimNext(now);
    const rig = makeRig({ maxQueued: 1 }, { store });
    // Still rendering in the store, so a fresh job fits.
    await expect(rig.queue.enqueue(request())).resolves.toMatchObject({ state: 'queued' });
  });

  it('stop() resolves, and a job whose render finishes afterwards leaves the store untouched', async () => {
    const rig = makeRig({}, { renderer: new FakeRenderer(80) });
    rig.queue.start();
    const job = await rig.queue.enqueue(request({ cacheKey: 'stopping' }));
    await waitState(rig, job.id, 'rendering');
    const before = rig.store.get(job.id);
    const eventsBefore = rig.events.history.length;
    await expect(rig.queue.stop()).resolves.toBeUndefined();
    // Let the abandoned render run to its end; nothing it does may reach the store or the stream.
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
    await waitFor(() => expect(rig.renderer.calls).toHaveLength(1));
    const started = Date.now();
    await rig.queue.stop();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(rig.store.get(job.id)?.state).toBe('rendering');
  });

  it('a failing attempt that settles after stop() does not retry or fail the job either', async () => {
    const rig = makeRig({}, { renderer: new FakeRenderer(60) });
    rig.renderer.plan.push('fail');
    rig.queue.start();
    const job = await rig.queue.enqueue(request());
    await waitState(rig, job.id, 'rendering');
    await rig.queue.stop();
    await waitFor(() => expect(rig.renderer.active).toBe(0));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(rig.store.get(job.id)).toMatchObject({ state: 'rendering', error: null, attempt: 1 });
    expect(rig.logs.filter((m) => m.includes('failed'))).toEqual([]);
  });

  it('the interrupted job is picked up by the next queue on the same store', async () => {
    const store = new MemoryJobStore();
    const files = new MemoryExportFiles();
    const first = makeRig({}, { store, files, renderer: new FakeRenderer(60) });
    first.queue.start();
    const job = await first.queue.enqueue(request({ cacheKey: 'resume' }));
    await waitState(first, job.id, 'rendering');
    await first.queue.stop();
    const second = makeRig({}, { store, files });
    second.queue.start();
    const done = await waitState(second, job.id, 'done');
    expect(done.attempt).toBe(2);
    expect(files.files.has('resume')).toBe(true);
  });

  it('stop() does not start queued jobs and rejects new enqueues', async () => {
    const rig = makeRig({ concurrency: 1 }, { renderer: new FakeRenderer(40) });
    rig.queue.start();
    const running = await rig.queue.enqueue(request());
    const waiting = await rig.queue.enqueue(request());
    await waitState(rig, running.id, 'rendering');
    await rig.queue.stop();
    expect(rig.store.get(waiting.id)?.state).toBe('queued');
    expect(rig.renderer.calls).toHaveLength(1);
    await expect(rig.queue.enqueue(request())).rejects.toThrow(/stopped/);
  });

  it('stop() on an idle, never-started queue resolves', async () => {
    const rig = makeRig();
    await expect(rig.queue.stop()).resolves.toBeUndefined();
  });

  it('stop() cancels a pending retry wake-up', async () => {
    const rig = makeRig({ backoffMs: () => 100 });
    rig.renderer.plan.push('fail');
    rig.queue.start();
    const job = await rig.queue.enqueue(request());
    await waitFor(() => expect(rig.store.get(job.id)).toMatchObject({ state: 'queued', attempt: 1 }));
    await rig.queue.stop();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(rig.store.get(job.id)).toMatchObject({ state: 'queued', attempt: 1 });
    expect(rig.renderer.calls).toHaveLength(1);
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

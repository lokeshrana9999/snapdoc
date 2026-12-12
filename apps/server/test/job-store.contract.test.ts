/**
 * One contract suite for the JobStore port, run against the in-memory fake and the SQLite adapter.
 * If the fake and the real store disagree, the queue tests (which use the fake) prove nothing.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteJobStore } from '../src/adapters/sqlite-job-store.js';
import type { JobResult, JobStore, NewJob } from '../src/ports.js';
import { openDb } from '../src/store/db.js';
import { MemoryJobStore } from './fakes/index.js';

interface Harness {
  store: JobStore;
  close: () => void;
}

interface Factory {
  name: string;
  make: () => Harness;
}

/** rmSync that survives Windows EBUSY/EPERM from Defender or the indexer holding fresh WAL files. */
const removeDir = (dir: string): void => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

const factories: Factory[] = [
  { name: 'MemoryJobStore', make: () => ({ store: new MemoryJobStore(), close: () => undefined }) },
  {
    name: 'SqliteJobStore',
    make: () => {
      const dir = mkdtempSync(path.join(tmpdir(), 'snapdoc-jobs-'));
      const db = openDb(path.join(dir, 'app.db'));
      return {
        store: new SqliteJobStore(db),
        close: () => {
          db.close();
          removeDir(dir);
        },
      };
    },
  },
];

/** t(n): an ISO timestamp n seconds after a fixed origin, so string order is time order. */
const t = (n: number): string => new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + n * 1000).toISOString();

const newJob = (id: string, over: Partial<NewJob> = {}): NewJob => ({
  id, docId: 'doc-a', versionId: `ver-${id}`, cacheKey: `key-${id}`, maxAttempts: 3, createdAt: t(0), ...over,
});

const result = (over: Partial<JobResult> = {}): JobResult => ({
  pages: 4, bytes: 1234, pdfSha: 'a'.repeat(64), renderMs: 250, ...over,
});

describe.each(factories)('JobStore contract: $name', ({ make }) => {
  let h: Harness;
  let store: JobStore;
  beforeEach(() => {
    h = make();
    store = h.store;
  });
  afterEach(() => {
    h.close();
  });

  describe('meta', () => {
    const meta = { brand: 'snapdoc', title: 'T', owner: 'O', revision: 'r1 · abcdef0', date: '12 Dec 2026' };

    it('returns the frozen metadata of a job, none for a job without it, and keeps it off the Job', () => {
      store.insert(newJob('j1', { meta }));
      store.insertCached(newJob('j2', { meta: { ...meta, title: 'U' } }), result(), t(1));
      store.insert(newJob('j3'));
      expect(store.metaOf('j1')).toEqual(meta);
      expect(store.metaOf('j2')).toEqual({ ...meta, title: 'U' });
      expect(store.metaOf('j3')).toBeUndefined();
      expect(store.metaOf('nope')).toBeUndefined();
      expect(store.get('j1')).not.toHaveProperty('meta');
      store.claimNext(t(2));
      expect(store.metaOf('j1')).toEqual(meta);
    });
  });

  describe('insert', () => {
    it('persists a queued job with attempt 0 and no result', () => {
      const job = store.insert(newJob('j1', { docId: 'doc-x', versionId: 'v9', cacheKey: 'k9', maxAttempts: 5, createdAt: t(7) }));
      expect(job).toEqual({
        id: 'j1', docId: 'doc-x', versionId: 'v9', cacheKey: 'k9', state: 'queued', attempt: 0, maxAttempts: 5,
        error: null, cached: false, pages: null, bytes: null, pdfSha: null, createdAt: t(7),
        startedAt: null, finishedAt: null, renderMs: null,
      });
      expect(store.get('j1')).toEqual(job);
    });

    it('is runnable at once', () => {
      store.insert(newJob('j1', { createdAt: t(3) }));
      expect(store.claimNext(t(3))?.id).toBe('j1');
    });

    it('rejects a duplicate id and leaves the first job untouched', () => {
      const first = store.insert(newJob('j1', { cacheKey: 'first' }));
      expect(() => store.insert(newJob('j1', { cacheKey: 'second' }))).toThrow();
      expect(() => store.insertCached(newJob('j1', { cacheKey: 'third' }), result(), t(1))).toThrow();
      expect(store.get('j1')).toEqual(first);
      expect(store.recent(10)).toHaveLength(1);
    });
  });

  describe('insertCached', () => {
    it('persists a finished job with cached true and the copied result', () => {
      const job = store.insertCached(newJob('c1', { createdAt: t(1) }), result({ renderMs: null }), t(2));
      expect(job).toMatchObject({
        id: 'c1', state: 'done', cached: true, attempt: 0, error: null,
        pages: 4, bytes: 1234, pdfSha: 'a'.repeat(64), renderMs: null, createdAt: t(1), finishedAt: t(2),
      });
      expect(store.get('c1')).toEqual(job);
    });

    it('never carries a render time, even when the result has one (a cache hit did not render)', () => {
      const job = store.insertCached(newJob('c1'), result({ renderMs: 250 }), t(1));
      expect(job.renderMs).toBeNull();
      expect(store.get('c1')?.renderMs).toBeNull();
    });

    it('is never claimed and not counted as active', () => {
      store.insertCached(newJob('c1'), result(), t(1));
      expect(store.claimNext(t(100))).toBeUndefined();
      expect(store.counts()).toEqual({ queued: 0, rendering: 0 });
      expect(store.findActive('key-c1')).toBeUndefined();
      expect(store.lastDone('key-c1')?.id).toBe('c1');
    });
  });

  describe('get', () => {
    it('returns undefined for a missing id', () => {
      expect(store.get('nope')).toBeUndefined();
    });
  });

  describe('recent', () => {
    beforeEach(() => {
      store.insert(newJob('j1', { docId: 'doc-a', createdAt: t(1) }));
      store.insert(newJob('j2', { docId: 'doc-b', createdAt: t(2) }));
      store.insert(newJob('j3', { docId: 'doc-a', createdAt: t(3) }));
      store.insert(newJob('j4', { docId: 'doc-b', createdAt: t(4) }));
    });

    it('lists the newest first', () => {
      expect(store.recent(10).map((j) => j.id)).toEqual(['j4', 'j3', 'j2', 'j1']);
    });

    it('filters by document', () => {
      expect(store.recent(10, 'doc-a').map((j) => j.id)).toEqual(['j3', 'j1']);
      expect(store.recent(10, 'doc-b').map((j) => j.id)).toEqual(['j4', 'j2']);
      expect(store.recent(10, 'doc-none')).toEqual([]);
    });

    it('honours the limit, with and without a document', () => {
      expect(store.recent(2).map((j) => j.id)).toEqual(['j4', 'j3']);
      expect(store.recent(1, 'doc-a').map((j) => j.id)).toEqual(['j3']);
      expect(store.recent(0)).toEqual([]);
    });

    it('breaks ties on createdAt by insertion order, later first', () => {
      store.insert(newJob('t1', { createdAt: t(9) }));
      store.insert(newJob('t2', { createdAt: t(9) }));
      expect(store.recent(2).map((j) => j.id)).toEqual(['t2', 't1']);
    });

    it('orders by insertion, not by createdAt: a later insert with an earlier createdAt (clock step back) is newest', () => {
      store.insert(newJob('late', { docId: 'doc-a', createdAt: t(0) }));
      expect(store.recent(10).map((j) => j.id)).toEqual(['late', 'j4', 'j3', 'j2', 'j1']);
      expect(store.recent(1).map((j) => j.id)).toEqual(['late']);
      expect(store.recent(10, 'doc-a').map((j) => j.id)).toEqual(['late', 'j3', 'j1']);
    });

    it('includes jobs in every state', () => {
      store.claimNext(t(10));
      store.insertCached(newJob('c1', { createdAt: t(5) }), result(), t(5));
      expect(store.recent(10).map((j) => j.id)).toContain('c1');
      expect(store.recent(10).map((j) => j.state).sort()).toEqual(['done', 'queued', 'queued', 'queued', 'rendering']);
    });
  });

  describe('findActive', () => {
    it('returns undefined when no job has the key', () => {
      store.insert(newJob('j1', { cacheKey: 'other' }));
      expect(store.findActive('k')).toBeUndefined();
    });

    it('returns the oldest queued or rendering job for the key', () => {
      store.insert(newJob('j1', { cacheKey: 'k', createdAt: t(1) }));
      store.insert(newJob('j2', { cacheKey: 'k', createdAt: t(2) }));
      store.insert(newJob('j3', { cacheKey: 'other', createdAt: t(3) }));
      expect(store.findActive('k')?.id).toBe('j1');
      // Still the oldest once it is rendering.
      expect(store.claimNext(t(10))?.id).toBe('j1');
      expect(store.findActive('k')).toMatchObject({ id: 'j1', state: 'rendering' });
    });

    it('ignores done and failed jobs', () => {
      store.insert(newJob('j1', { cacheKey: 'k', createdAt: t(1) }));
      store.insert(newJob('j2', { cacheKey: 'k', createdAt: t(2) }));
      store.insert(newJob('j3', { cacheKey: 'k', createdAt: t(3) }));
      store.claimNext(t(10));
      store.claimNext(t(10));
      store.complete('j1', result(), t(11));
      store.fail('j2', 'boom', t(11));
      expect(store.findActive('k')?.id).toBe('j3');
      store.complete('j3', result(), t(12));
      expect(store.findActive('k')).toBeUndefined();
    });

    it('does not see a cached job', () => {
      store.insertCached(newJob('c1', { cacheKey: 'k' }), result(), t(1));
      expect(store.findActive('k')).toBeUndefined();
    });
  });

  describe('lastDone', () => {
    it('returns undefined when nothing is done for the key', () => {
      store.insert(newJob('j1', { cacheKey: 'k' }));
      expect(store.lastDone('k')).toBeUndefined();
    });

    it('returns the newest done job for the key, ignoring failed and active ones', () => {
      store.insert(newJob('j1', { cacheKey: 'k', createdAt: t(1) }));
      store.insert(newJob('j2', { cacheKey: 'k', createdAt: t(2) }));
      store.insert(newJob('j3', { cacheKey: 'k', createdAt: t(3) }));
      store.insert(newJob('j4', { cacheKey: 'k', createdAt: t(4) }));
      store.insert(newJob('j5', { cacheKey: 'other', createdAt: t(5) }));
      for (let i = 0; i < 5; i++) store.claimNext(t(10));
      store.complete('j1', result({ pages: 1 }), t(11));
      store.complete('j2', result({ pages: 2 }), t(12));
      store.fail('j3', 'boom', t(13));
      store.complete('j5', result({ pages: 9 }), t(14));
      // j4 is still rendering.
      expect(store.lastDone('k')).toMatchObject({ id: 'j2', pages: 2, state: 'done' });
    });

    it('sees cached jobs too', () => {
      store.insert(newJob('j1', { cacheKey: 'k', createdAt: t(1) }));
      store.claimNext(t(2));
      store.complete('j1', result({ pages: 3 }), t(3));
      store.insertCached(newJob('c1', { cacheKey: 'k', createdAt: t(4) }), result({ pages: 3, renderMs: null }), t(4));
      expect(store.lastDone('k')?.id).toBe('c1');
    });
  });

  describe('counts', () => {
    it('is zero for an empty store', () => {
      expect(store.counts()).toEqual({ queued: 0, rendering: 0 });
    });

    it('counts queued and rendering jobs only', () => {
      for (let i = 1; i <= 5; i++) store.insert(newJob(`j${i}`, { createdAt: t(i) }));
      expect(store.counts()).toEqual({ queued: 5, rendering: 0 });
      store.claimNext(t(10));
      store.claimNext(t(10));
      store.claimNext(t(10));
      expect(store.counts()).toEqual({ queued: 2, rendering: 3 });
      store.complete('j1', result(), t(11));
      store.fail('j2', 'x', t(11));
      store.retry('j3', 'again', t(12));
      expect(store.counts()).toEqual({ queued: 3, rendering: 0 });
    });
  });

  describe('claimNext', () => {
    it('returns undefined when there is nothing runnable', () => {
      expect(store.claimNext(t(0))).toBeUndefined();
      store.insert(newJob('j1'));
      store.claimNext(t(1));
      expect(store.claimNext(t(2))).toBeUndefined();
    });

    it('takes the oldest queued job and marks it rendering', () => {
      store.insert(newJob('j1', { createdAt: t(1) }));
      store.insert(newJob('j2', { createdAt: t(2) }));
      const claimed = store.claimNext(t(10));
      expect(claimed).toMatchObject({ id: 'j1', state: 'rendering', attempt: 1, startedAt: t(10), finishedAt: null });
      expect(store.get('j1')).toEqual(claimed);
      expect(store.get('j2')?.state).toBe('queued');
      expect(store.claimNext(t(10))?.id).toBe('j2');
      expect(store.claimNext(t(10))).toBeUndefined();
    });

    it('increments the attempt on every claim', () => {
      store.insert(newJob('j1'));
      expect(store.claimNext(t(1))?.attempt).toBe(1);
      store.retry('j1', 'e1', t(2));
      expect(store.claimNext(t(2))?.attempt).toBe(2);
      store.retry('j1', 'e2', t(3));
      expect(store.claimNext(t(3))).toMatchObject({ attempt: 3, startedAt: t(3) });
    });

    it('does not claim a retried job before its notBefore, and skips past it to a later runnable job', () => {
      store.insert(newJob('j1', { createdAt: t(1) }));
      store.insert(newJob('j2', { createdAt: t(2) }));
      store.claimNext(t(5));
      store.retry('j1', 'boom', t(20));
      // j1 is older but backed off; j2 is runnable.
      expect(store.claimNext(t(10))?.id).toBe('j2');
      expect(store.claimNext(t(19))).toBeUndefined();
      expect(store.claimNext(t(20))).toMatchObject({ id: 'j1', attempt: 2 });
    });

    it('takes the oldest runnable job again once several are runnable', () => {
      store.insert(newJob('j1', { createdAt: t(1) }));
      store.insert(newJob('j2', { createdAt: t(2) }));
      store.claimNext(t(3));
      store.claimNext(t(3));
      store.retry('j2', 'b', t(5));
      store.retry('j1', 'a', t(6));
      // Insertion order, not retry order, decides between runnable jobs.
      expect(store.claimNext(t(7))?.id).toBe('j1');
      expect(store.claimNext(t(7))?.id).toBe('j2');
    });

    it('claims in insertion order even when a later insert carries an earlier createdAt', () => {
      store.insert(newJob('j1', { createdAt: t(5) }));
      store.insert(newJob('late', { createdAt: t(1) }));
      expect(store.claimNext(t(10))?.id).toBe('j1');
      expect(store.claimNext(t(10))?.id).toBe('late');
    });

    it('never hands the same job to two claims', () => {
      store.insert(newJob('j1'));
      const first = store.claimNext(t(1));
      const second = store.claimNext(t(1));
      expect(first?.id).toBe('j1');
      expect(second).toBeUndefined();
    });
  });

  describe('retry', () => {
    it('puts the job back in the queue with the error and notBefore, keeping the attempt count', () => {
      store.insert(newJob('j1'));
      store.claimNext(t(1));
      const job = store.retry('j1', 'Render did not finish', t(9));
      expect(job).toMatchObject({ id: 'j1', state: 'queued', error: 'Render did not finish', attempt: 1, finishedAt: null });
      expect(store.get('j1')).toEqual(job);
      expect(store.counts()).toEqual({ queued: 1, rendering: 0 });
      expect(store.nextRunnableAt()).toBe(t(9));
    });

    it('overwrites the error of a previous attempt', () => {
      store.insert(newJob('j1'));
      store.claimNext(t(1));
      store.retry('j1', 'first', t(2));
      store.claimNext(t(2));
      expect(store.retry('j1', 'second', t(3)).error).toBe('second');
    });
  });

  describe('complete', () => {
    it('finishes the job with the result and clears an earlier error', () => {
      store.insert(newJob('j1'));
      store.claimNext(t(1));
      store.retry('j1', 'transient', t(2));
      store.claimNext(t(2));
      const job = store.complete('j1', result({ pages: 7, bytes: 99, pdfSha: 'b'.repeat(64), renderMs: 321 }), t(5));
      expect(job).toMatchObject({
        id: 'j1', state: 'done', error: null, attempt: 2, cached: false,
        pages: 7, bytes: 99, pdfSha: 'b'.repeat(64), renderMs: 321, finishedAt: t(5), startedAt: t(2),
      });
      expect(store.get('j1')).toEqual(job);
    });
  });

  describe('fail', () => {
    it('fails the job for good with the error and finish time', () => {
      store.insert(newJob('j1'));
      store.claimNext(t(1));
      const job = store.fail('j1', 'Target page closed', t(4));
      expect(job).toMatchObject({
        id: 'j1', state: 'failed', error: 'Target page closed', finishedAt: t(4), attempt: 1,
        pages: null, bytes: null, pdfSha: null,
      });
      expect(store.get('j1')).toEqual(job);
      expect(store.claimNext(t(100))).toBeUndefined();
      expect(store.counts()).toEqual({ queued: 0, rendering: 0 });
    });
  });

  describe('requeueRendering', () => {
    it('returns 0 and changes nothing when no job is rendering', () => {
      store.insert(newJob('j1'));
      store.insertCached(newJob('c1'), result(), t(1));
      expect(store.requeueRendering()).toBe(0);
      expect(store.get('j1')?.state).toBe('queued');
      expect(store.get('c1')?.state).toBe('done');
    });

    it('puts every rendering job back to queued and returns how many', () => {
      for (let i = 1; i <= 4; i++) store.insert(newJob(`j${i}`, { createdAt: t(i) }));
      store.claimNext(t(10));
      store.claimNext(t(10));
      store.claimNext(t(10));
      store.complete('j3', result(), t(11));
      // j1 and j2 are rendering, j3 done, j4 queued.
      expect(store.requeueRendering()).toBe(2);
      expect(store.counts()).toEqual({ queued: 3, rendering: 0 });
      expect(store.get('j3')?.state).toBe('done');
      expect(store.get('j1')).toMatchObject({ state: 'queued', attempt: 1 });
    });

    it('makes the jobs claimable immediately, even by an earlier clock reading, oldest first', () => {
      store.insert(newJob('j1', { createdAt: t(50) }));
      store.insert(newJob('j2', { createdAt: t(51) }));
      store.claimNext(t(60));
      store.claimNext(t(60));
      store.retry('j2', 'later', t(500));
      store.claimNext(t(500));
      expect(store.requeueRendering()).toBe(2);
      expect(store.claimNext(t(0))?.id).toBe('j1');
      expect(store.claimNext(t(0))).toMatchObject({ id: 'j2', attempt: 3 });
    });
  });

  describe('nextRunnableAt', () => {
    it('is undefined when no job is queued', () => {
      expect(store.nextRunnableAt()).toBeUndefined();
      store.insert(newJob('j1'));
      store.claimNext(t(1));
      expect(store.nextRunnableAt()).toBeUndefined();
    });

    it('is the earliest notBefore among queued jobs only', () => {
      store.insert(newJob('j1', { createdAt: t(1) }));
      store.insert(newJob('j2', { createdAt: t(2) }));
      store.insert(newJob('j3', { createdAt: t(3) }));
      store.insertCached(newJob('c1', { createdAt: t(0) }), result(), t(0));
      // A new job is runnable from its createdAt.
      expect(store.nextRunnableAt()).toBe(t(1));
      store.claimNext(t(10));
      store.claimNext(t(10));
      store.retry('j1', 'x', t(40));
      store.retry('j2', 'y', t(30));
      // j3 (created at t3) is still the earliest.
      expect(store.nextRunnableAt()).toBe(t(3));
      expect(store.claimNext(t(10))?.id).toBe('j3');
      expect(store.nextRunnableAt()).toBe(t(30));
    });
  });
});

describe('SqliteJobStore persistence', () => {
  let dir: string;
  let db: Database.Database | undefined;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'snapdoc-jobs-'));
  });
  afterEach(() => {
    db?.close();
    db = undefined;
    removeDir(dir);
  });

  it('two connections on one file never claim the same job', () => {
    const file = path.join(dir, 'app.db');
    db = openDb(file);
    const other = openDb(file);
    try {
      const a = new SqliteJobStore(db);
      const b = new SqliteJobStore(other);
      for (let i = 1; i <= 12; i++) a.insert(newJob(`j${i}`, { createdAt: t(i) }));
      const claimed: string[] = [];
      // Alternate between the connections: each must see the other's claims, so state lives in the file.
      for (let i = 0; i < 20; i++) {
        const job = (i % 2 === 0 ? a : b).claimNext(t(100));
        if (job) claimed.push(job.id);
      }
      expect(claimed).toHaveLength(12);
      expect(new Set(claimed).size).toBe(12);
      expect(claimed).toEqual(Array.from({ length: 12 }, (_, i) => `j${i + 1}`));
      expect(a.counts()).toEqual({ queued: 0, rendering: 12 });
      expect(b.counts()).toEqual({ queued: 0, rendering: 12 });
      expect(a.get('j1')).toMatchObject({ state: 'rendering', attempt: 1 });
    } finally {
      other.close();
    }
  });

  it('keeps every job field, order and the retry time across close and reopen', () => {
    const file = path.join(dir, 'app.db');
    db = openDb(file);
    const first = new SqliteJobStore(db);
    first.insert(newJob('j1', { createdAt: t(1), cacheKey: 'k1' }));
    first.insert(newJob('j2', { createdAt: t(2), cacheKey: 'k2' }));
    first.insert(newJob('j3', { createdAt: t(3), cacheKey: 'k3' }));
    first.insertCached(newJob('c1', { createdAt: t(4), cacheKey: 'k4' }), result({ renderMs: null }), t(4));
    first.claimNext(t(10)); // j1 rendering
    first.claimNext(t(10)); // j2 rendering
    first.retry('j2', 'transient', t(60)); // j2 queued, backed off
    const before = first.recent(10);
    db.close();

    db = openDb(file);
    const second = new SqliteJobStore(db);
    expect(second.recent(10)).toEqual(before);
    expect(second.get('j1')).toMatchObject({ state: 'rendering', attempt: 1, startedAt: t(10) });
    expect(second.get('c1')).toMatchObject({ state: 'done', cached: true });
    expect(second.counts()).toEqual({ queued: 2, rendering: 1 });
    // The backoff survived: j2 is not claimable before t(60), j3 is.
    expect(second.nextRunnableAt()).toBe(t(3));
    expect(second.claimNext(t(20))?.id).toBe('j3');
    expect(second.claimNext(t(59))).toBeUndefined();
    expect(second.claimNext(t(60))).toMatchObject({ id: 'j2', attempt: 2 });
    // A job left rendering by the old process is requeued by the new one.
    expect(second.requeueRendering()).toBe(3);
  });

  it('creates the table once: opening an existing file does not lose rows', () => {
    const file = path.join(dir, 'app.db');
    db = openDb(file);
    new SqliteJobStore(db).insert(newJob('j1'));
    db.close();
    db = openDb(file);
    db.close();
    db = openDb(file);
    expect(new SqliteJobStore(db).get('j1')?.state).toBe('queued');
  });
});

/**
 * Paper metadata (phase 7.5d): buildExportMeta is pure, the cache key covers it, the owner comes from
 * config, requestExport freezes it with the job, a SQLite job row keeps it (also in a database created
 * before the column existed), and the queue hands the job's own copy to the renderer.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { ExportMeta } from '@snapdoc/contracts';
import { SqliteJobStore } from '../src/adapters/sqlite-job-store.js';
import { DEFAULT_OWNER, resolveOwner } from '../src/config.js';
import type { RenderInput } from '../src/ports.js';
import { buildExportMeta, exportCacheKey, formatExportDate, RENDER_OPTIONS } from '../src/services/export.js';
import { ExportQueue } from '../src/services/export-queue.js';
import { openDb } from '../src/store/db.js';
import { FakeRenderer, MemoryEventStream, MemoryExportFiles, MemoryJobStore } from './fakes/index.js';

const META: ExportMeta = {
  brand: 'snapdoc', title: 'SSO onboarding', owner: 'IT Operations', revision: 'r7 · 3f2a9c1', date: '12 Dec 2026',
};
const SHA = '3f2a9c1' + 'e'.repeat(57);

describe('buildExportMeta', () => {
  const source = {
    docId: 'doc-a', markdown: '# SSO onboarding\n\nBody', owner: 'IT Operations', docRev: 7, manifestSha: SHA,
    versionCreatedAt: '2026-12-12T23:59:59.999Z',
  };

  it('prints brand, the first heading, owner, "r<rev> · <7 sha>" and an explicit UTC date', () => {
    expect(buildExportMeta(source)).toEqual(META);
  });

  it('is a pure function of its inputs: the date is the version\'s UTC day, never the clock or the time zone', () => {
    expect(buildExportMeta({ ...source, versionCreatedAt: '2026-01-02T00:00:00.000Z' }).date).toBe('2 Jan 2026');
    expect(buildExportMeta({ ...source, versionCreatedAt: '2026-09-30T23:30:00-05:00' }).date).toBe('1 Oct 2026');
    expect(buildExportMeta(source)).toEqual(buildExportMeta({ ...source }));
  });

  it('falls back to the document id without a heading and clips a very long title', () => {
    expect(buildExportMeta({ ...source, markdown: 'No heading here' }).title).toBe('doc-a');
    expect([...buildExportMeta({ ...source, markdown: `# ${'T'.repeat(500)}` }).title]).toHaveLength(200);
    expect(buildExportMeta({ ...source, markdown: '#   Spaced   out  title  ' }).title).toBe('Spaced out title');
  });

  it('rejects a timestamp it cannot read', () => {
    expect(() => formatExportDate('not a date')).toThrow(/Invalid export timestamp/);
  });
});

describe('owner config', () => {
  it('defaults to "Local workspace" and trims, collapses and caps SNAPDOC_OWNER', () => {
    expect(DEFAULT_OWNER).toBe('Local workspace');
    expect(resolveOwner(undefined)).toBe('Local workspace');
    expect(resolveOwner('   ')).toBe('Local workspace');
    expect(resolveOwner('  Acme   IT\nOps ')).toBe('Acme IT Ops');
    expect([...resolveOwner('x'.repeat(200))]).toHaveLength(80);
  });
});

describe('exportCacheKey with metadata', () => {
  it('is unchanged without metadata and changes with any printed field', () => {
    const bare = exportCacheKey(SHA, 'r1');
    expect(exportCacheKey(SHA, 'r1', RENDER_OPTIONS, undefined)).toBe(bare);
    const keyed = exportCacheKey(SHA, 'r1', RENDER_OPTIONS, META);
    expect(keyed).not.toBe(bare);
    expect(exportCacheKey(SHA, 'r1', RENDER_OPTIONS, { ...META })).toBe(keyed);
    for (const field of ['title', 'owner', 'revision', 'date', 'brand'] as const) {
      expect(exportCacheKey(SHA, 'r1', RENDER_OPTIONS, { ...META, [field]: 'other' }), field).not.toBe(keyed);
    }
  });
});

describe('SqliteJobStore metadata', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const folder = (): string => {
    const dir = mkdtempSync(path.join(tmpdir(), 'snapdoc-meta-'));
    dirs.push(dir);
    return dir;
  };
  const job = (id: string, meta?: ExportMeta) => ({
    id, docId: 'doc-a', versionId: 'v1', cacheKey: `key-${id}`, maxAttempts: 3, createdAt: '2026-12-12T00:00:00.000Z',
    ...(meta ? { meta } : {}),
  });

  it('keeps the metadata with the job, for queued and cached jobs, and never rewrites it', () => {
    const db = openDb(path.join(folder(), 'app.db'));
    try {
      const store = new SqliteJobStore(db);
      store.insert(job('a', META));
      store.insertCached(job('b', { ...META, title: 'Other' }), { pages: 1, bytes: 10, pdfSha: 'x', renderMs: null }, '2026-12-12T00:00:01.000Z');
      store.insert(job('c'));
      expect(store.metaOf('a')).toEqual(META);
      expect(store.metaOf('b')).toEqual({ ...META, title: 'Other' });
      expect(store.metaOf('c')).toBeUndefined();
      expect(store.metaOf('missing')).toBeUndefined();
      store.claimNext('2026-12-12T00:00:02.000Z');
      store.complete('a', { pages: 2, bytes: 20, pdfSha: 'y', renderMs: 5 }, '2026-12-12T00:00:03.000Z');
      expect(store.metaOf('a')).toEqual(META);
      // The HTTP job does not carry it.
      expect(store.get('a')).not.toHaveProperty('meta');
    } finally {
      db.close();
    }
  });

  it('adds the column to a database created before it existed, keeping old rows readable', () => {
    const file = path.join(folder(), 'app.db');
    const old = new Database(file);
    old.exec(`CREATE TABLE export_jobs (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, doc_id TEXT NOT NULL, version_id TEXT NOT NULL,
      cache_key TEXT NOT NULL, state TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL,
      error TEXT, cached INTEGER NOT NULL DEFAULT 0, pages INTEGER, bytes INTEGER, pdf_sha TEXT, render_ms INTEGER,
      not_before TEXT NOT NULL, created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT);
      INSERT INTO export_jobs (id, doc_id, version_id, cache_key, state, max_attempts, not_before, created_at)
      VALUES ('old', 'doc-a', 'v0', 'key-old', 'queued', 3, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');`);
    old.close();
    const db = new Database(file);
    try {
      const store = new SqliteJobStore(db);
      expect(store.get('old')?.state).toBe('queued');
      expect(store.metaOf('old')).toBeUndefined();
      store.insert(job('new', META));
      expect(store.metaOf('new')).toEqual(META);
      // A second store on the same file (the server opens two connections) finds the column present.
      expect(() => new SqliteJobStore(db)).not.toThrow();
    } finally {
      db.close();
    }
  });
});

describe('ExportQueue and metadata', () => {
  const INPUT: RenderInput = {
    docId: 'doc-a', markdown: '# Live', images: [], createdAt: '2026-12-12T00:00:00.000Z', options: RENDER_OPTIONS,
  };

  function queue(renderer: FakeRenderer, store = new MemoryJobStore()) {
    let n = 0;
    const q = new ExportQueue({
      store, files: new MemoryExportFiles(), events: new MemoryEventStream(), renderer,
      clock: { now: () => new Date() }, ids: { uuid: () => `job-${++n}` },
      loadInput: () => INPUT,
    }, { concurrency: 1, backoffMs: () => 1 });
    q.start();
    return { q, store };
  }

  const settle = async (q: ExportQueue, id: string) => {
    for (let i = 0; i < 400 && q.get(id)?.state !== 'done' && q.get(id)?.state !== 'failed'; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return q.get(id)!;
  };

  it('stores the metadata at enqueue and renders every attempt with the job\'s own copy', async () => {
    const renderer = new FakeRenderer(1);
    renderer.plan.push('fail', 'ok');
    const { q, store } = queue(renderer);
    const job = await q.enqueue({ docId: 'doc-a', versionId: 'v1', cacheKey: 'a'.repeat(64), force: false, meta: META });
    expect(store.metaOf(job.id)).toEqual(META);
    expect((await settle(q, job.id)).state).toBe('done');
    expect(renderer.calls).toHaveLength(2);
    for (const call of renderer.calls) expect(call.meta).toEqual(META);
    await q.stop();
  });

  it('passes the loaded input through untouched when a job has no metadata', async () => {
    const renderer = new FakeRenderer(1);
    const { q } = queue(renderer);
    const job = await q.enqueue({ docId: 'doc-a', versionId: 'v1', cacheKey: 'b'.repeat(64), force: false });
    expect((await settle(q, job.id)).state).toBe('done');
    expect(renderer.calls[0]).toBe(INPUT);
    await q.stop();
  });
});

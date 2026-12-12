/** SqliteVersionStore against the VersionStore port: ordering, lookups, and sharing the repo's transactions. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteRepo } from '../src/adapters/sqlite-repo.js';
import { SqliteVersionStore } from '../src/adapters/sqlite-version-store.js';
import type { NewVersion } from '../src/ports.js';
import { openDb } from '../src/store/db.js';

let dir: string;
let db: Database.Database;
let store: SqliteVersionStore;
let repo: SqliteRepo;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'snapdoc-vstore-'));
  db = openDb(path.join(dir, 'app.db'));
  store = new SqliteVersionStore(db);
  repo = new SqliteRepo(db);
});
afterEach(() => {
  db?.close();
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const version = (id: string, over: Partial<NewVersion> = {}): NewVersion => ({
  id, docId: 'doc', kind: 'auto', mdSha: `md-${id}`, createdAt: '2026-01-01T00:00:00.000Z', ...over,
});

describe('SqliteVersionStore', () => {
  it('round-trips every column', () => {
    store.insert(version('a', { parentId: 'p', label: 'L', manifestSha: 'm', editsJson: '[]', statsJson: '{"words":1}', kind: 'restore' }));
    expect(store.get('a')).toEqual({
      id: 'a', doc_id: 'doc', parent_id: 'p', kind: 'restore', label: 'L', md_sha: 'md-a',
      manifest_sha: 'm', edits_json: '[]', stats_json: '{"words":1}', created_at: '2026-01-01T00:00:00.000Z',
    });
    expect(store.get('missing')).toBeUndefined();
  });

  it('orders newest first, breaking same-millisecond ties by insertion order', () => {
    store.insert(version('old', { createdAt: '2026-01-01T00:00:00.000Z' }));
    store.insert(version('tie1', { createdAt: '2026-01-02T00:00:00.000Z' }));
    store.insert(version('tie2', { createdAt: '2026-01-02T00:00:00.000Z' }));
    store.insert(version('other', { docId: 'other', createdAt: '2027-01-01T00:00:00.000Z' }));
    expect(store.list('doc', 10).map((v) => v.id)).toEqual(['tie2', 'tie1', 'old']);
    expect(store.list('doc', 2).map((v) => v.id)).toEqual(['tie2', 'tie1']);
    expect(store.latest('doc')?.id).toBe('tie2');
    expect(store.latest('nobody')).toBeUndefined();
  });

  it('finds by markdown sha and kind, and the oldest by manifest and kind; counts by kind', () => {
    store.insert(version('e1', { kind: 'export', manifestSha: 'm', createdAt: '2026-01-01T00:00:00.000Z' }));
    store.insert(version('e2', { kind: 'export', manifestSha: 'm', createdAt: '2026-01-03T00:00:00.000Z' }));
    store.insert(version('a1', { kind: 'auto', manifestSha: 'm' }));
    expect(store.findByManifest('doc', 'm', 'export')?.id).toBe('e1');
    expect(store.findByManifest('doc', 'm', 'manual')).toBeUndefined();
    expect(store.find('doc', 'md-a1', 'auto')).toBe('a1');
    expect(store.find('doc', 'md-a1', 'export')).toBeUndefined();
    expect(store.count('doc', 'export')).toBe(2);
  });

  it('commits and rolls back with the repo transaction', () => {
    expect(() => repo.transaction(() => {
      store.insert(version('gone'));
      throw new Error('abort');
    })).toThrow('abort');
    expect(store.get('gone')).toBeUndefined();
    repo.transaction(() => store.insert(version('kept')));
    expect(store.get('kept')).toBeDefined();
  });
});

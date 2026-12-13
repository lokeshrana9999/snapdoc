/** SQLite schema and database initialization. */
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS docs (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  rev INTEGER NOT NULL,
  md_sha TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS guide_trash (doc_id TEXT PRIMARY KEY REFERENCES docs(id));
CREATE TABLE IF NOT EXISTS blobs (
  sha TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  content TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS image_edits (
  doc_id TEXT NOT NULL,
  image_name TEXT NOT NULL,
  layer_sha TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (doc_id, image_name)
);
CREATE TABLE IF NOT EXISTS versions (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  parent_id TEXT,
  kind TEXT NOT NULL,
  label TEXT,
  manifest_sha TEXT,
  md_sha TEXT,
  edits_json TEXT,
  stats_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS versions_doc ON versions (doc_id, created_at);
CREATE INDEX IF NOT EXISTS versions_manifest ON versions (doc_id, manifest_sha);
CREATE TABLE IF NOT EXISTS export_jobs (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  doc_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  cache_key TEXT NOT NULL,
  state TEXT NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL,
  error TEXT,
  cached INTEGER NOT NULL DEFAULT 0,
  pages INTEGER,
  bytes INTEGER,
  pdf_sha TEXT,
  render_ms INTEGER,
  not_before TEXT NOT NULL,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS export_jobs_state ON export_jobs (state, not_before, seq);
CREATE INDEX IF NOT EXISTS export_jobs_key ON export_jobs (cache_key, state);
CREATE INDEX IF NOT EXISTS export_jobs_doc ON export_jobs (doc_id, seq);
`;

export function openDb(file: string): Database.Database {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}

/**
 * A second connection to the same file for export job state, with synchronous = NORMAL (the
 * pragma is per connection). In WAL mode that survives a process crash and skips the fsync per
 * commit, which on a disk busy with Chromium output can stall the event loop for hundreds of ms.
 * A power cut can lose the newest job rows: at worst a job re-renders. Documents keep FULL.
 */
export function openJobsDb(file: string): Database.Database {
  const db = openDb(file);
  db.pragma('synchronous = NORMAL');
  return db;
}

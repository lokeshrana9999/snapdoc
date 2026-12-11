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

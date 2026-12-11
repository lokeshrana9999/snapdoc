/**
 * SQLite schema and the prepared statements every route uses.
 * better-sqlite3 is synchronous, so each request handler runs to completion without interleaving.
 */
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export interface DocRow {
  id: string;
  title: string;
  rev: number;
  md_sha: string;
  updated_at: string;
}

export type VersionKind = 'auto' | 'manual' | 'export' | 'restore' | 'import' | 'conflict';

export interface NewVersion {
  id: string;
  docId: string;
  parentId?: string | null;
  kind: VersionKind;
  label?: string | null;
  mdSha: string;
  createdAt: string;
}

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

export interface EditRow {
  layer_sha: string;
  updated_at: string;
}

export class Repo {
  private readonly stmts;

  constructor(readonly db: Database.Database) {
    this.stmts = {
      listDocs: db.prepare<[], DocRow>('SELECT * FROM docs ORDER BY id'),
      getDoc: db.prepare<[string], DocRow>('SELECT * FROM docs WHERE id = ?'),
      countDocs: db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM docs'),
      insertDoc: db.prepare(
        'INSERT INTO docs (id, title, rev, md_sha, updated_at) VALUES (@id, @title, @rev, @md_sha, @updated_at)',
      ),
      updateDoc: db.prepare(
        'UPDATE docs SET title = @title, rev = @rev, md_sha = @md_sha, updated_at = @updated_at WHERE id = @id',
      ),
      putBlob: db.prepare('INSERT OR IGNORE INTO blobs (sha, kind, content) VALUES (?, ?, ?)'),
      getBlob: db.prepare<[string], { content: string }>('SELECT content FROM blobs WHERE sha = ?'),
      getEdit: db.prepare<[string, string], EditRow>(
        'SELECT layer_sha, updated_at FROM image_edits WHERE doc_id = ? AND image_name = ?',
      ),
      listEdits: db.prepare<[string], { image_name: string; layer_sha: string }>(
        'SELECT image_name, layer_sha FROM image_edits WHERE doc_id = ?',
      ),
      upsertEdit: db.prepare(
        `INSERT INTO image_edits (doc_id, image_name, layer_sha, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (doc_id, image_name) DO UPDATE SET layer_sha = excluded.layer_sha, updated_at = excluded.updated_at`,
      ),
      deleteEdit: db.prepare('DELETE FROM image_edits WHERE doc_id = ? AND image_name = ?'),
      insertVersion: db.prepare(
        `INSERT INTO versions (id, doc_id, parent_id, kind, label, md_sha, created_at)
         VALUES (@id, @docId, @parentId, @kind, @label, @mdSha, @createdAt)`,
      ),
      findVersion: db.prepare<[string, string, string], { id: string }>(
        'SELECT id FROM versions WHERE doc_id = ? AND md_sha = ? AND kind = ? LIMIT 1',
      ),
      countVersions: db.prepare<[string, string], { n: number }>(
        'SELECT COUNT(*) AS n FROM versions WHERE doc_id = ? AND kind = ?',
      ),
    };
  }

  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  listDocs(): DocRow[] {
    return this.stmts.listDocs.all();
  }
  getDoc(id: string): DocRow | undefined {
    return this.stmts.getDoc.get(id);
  }
  countDocs(): number {
    return this.stmts.countDocs.get()?.n ?? 0;
  }
  insertDoc(row: DocRow): void {
    this.stmts.insertDoc.run(row);
  }
  updateDoc(row: DocRow): void {
    this.stmts.updateDoc.run(row);
  }

  putBlob(sha: string, kind: string, content: string): void {
    this.stmts.putBlob.run(sha, kind, content);
  }
  getBlob(sha: string): string | undefined {
    return this.stmts.getBlob.get(sha)?.content;
  }

  getEdit(docId: string, name: string): EditRow | undefined {
    return this.stmts.getEdit.get(docId, name);
  }
  /** image name -> layer sha for every edited image of a doc. */
  editShas(docId: string): Map<string, string> {
    return new Map(this.stmts.listEdits.all(docId).map((r) => [r.image_name, r.layer_sha]));
  }
  upsertEdit(docId: string, name: string, layerSha: string, updatedAt: string): void {
    this.stmts.upsertEdit.run(docId, name, layerSha, updatedAt);
  }
  deleteEdit(docId: string, name: string): void {
    this.stmts.deleteEdit.run(docId, name);
  }

  insertVersion(v: NewVersion): void {
    this.stmts.insertVersion.run({
      id: v.id,
      docId: v.docId,
      parentId: v.parentId ?? null,
      kind: v.kind,
      label: v.label ?? null,
      mdSha: v.mdSha,
      createdAt: v.createdAt,
    });
  }
  /** Id of an existing version of this doc with the same markdown sha and kind, if any. */
  findVersion(docId: string, mdSha: string, kind: VersionKind): string | undefined {
    return this.stmts.findVersion.get(docId, mdSha, kind)?.id;
  }
  countVersions(docId: string, kind: VersionKind): number {
    return this.stmts.countVersions.get(docId, kind)?.n ?? 0;
  }
}

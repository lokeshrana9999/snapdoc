import type Database from 'better-sqlite3';
import type { DocRow, EditRow, MetaRepo, NewVersion, VersionKind, VersionRow } from '../ports.js';

const VERSION_COLUMNS = 'id, doc_id, kind, md_sha, manifest_sha, edits_json, created_at';

export class SqliteRepo implements MetaRepo {
  private readonly stmts;

  constructor(private readonly db: Database.Database) {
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
        `INSERT INTO versions (id, doc_id, parent_id, kind, label, md_sha, manifest_sha, edits_json, created_at)
         VALUES (@id, @docId, @parentId, @kind, @label, @mdSha, @manifestSha, @editsJson, @createdAt)`,
      ),
      findVersion: db.prepare<[string, string, string], { id: string }>(
        'SELECT id FROM versions WHERE doc_id = ? AND md_sha = ? AND kind = ? LIMIT 1',
      ),
      countVersions: db.prepare<[string, string], { n: number }>(
        'SELECT COUNT(*) AS n FROM versions WHERE doc_id = ? AND kind = ?',
      ),
      findVersionByManifest: db.prepare<[string, string, string], VersionRow>(
        `SELECT ${VERSION_COLUMNS} FROM versions WHERE doc_id = ? AND manifest_sha = ? AND kind = ?
         ORDER BY created_at, rowid LIMIT 1`,
      ),
      getVersion: db.prepare<[string], VersionRow>(`SELECT ${VERSION_COLUMNS} FROM versions WHERE id = ?`),
    };
  }

  findVersionByManifest(docId: string, manifestSha: string, kind: VersionKind): VersionRow | undefined {
    return this.stmts.findVersionByManifest.get(docId, manifestSha, kind);
  }
  getVersion(id: string): VersionRow | undefined {
    return this.stmts.getVersion.get(id);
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
      manifestSha: v.manifestSha ?? null,
      editsJson: v.editsJson ?? null,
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

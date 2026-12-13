import type Database from 'better-sqlite3';
import type { DocRow, EditRow, MetaRepo } from '../ports.js';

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
      getBlob: db.prepare<[string], { kind: string; content: string }>('SELECT kind, content FROM blobs WHERE sha = ?'),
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
    };
  }

  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  trashedIds(): Set<string> {
    return new Set(this.db.prepare<[], { doc_id: string }>('SELECT doc_id FROM guide_trash').all().map(row => row.doc_id));
  }

  setTrashed(id: string, hidden: boolean): void {
    this.db.prepare(hidden ? 'INSERT OR IGNORE INTO guide_trash VALUES (?)' : 'DELETE FROM guide_trash WHERE doc_id = ?').run(id);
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
  getBlobEntry(sha: string): { kind: string; content: string } | undefined {
    return this.stmts.getBlob.get(sha);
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
}

import type Database from 'better-sqlite3';
import type { NewVersion, VersionKind, VersionRow, VersionStore } from '../ports.js';

const COLUMNS = 'id, doc_id, parent_id, kind, label, md_sha, manifest_sha, edits_json, stats_json, created_at';
/** Newest first; rowid breaks ties between versions taken in the same millisecond. */
const NEWEST = 'ORDER BY created_at DESC, rowid DESC';

/** Version rows on the documents connection, so `SqliteRepo.transaction` covers them. */
export class SqliteVersionStore implements VersionStore {
  private readonly stmts;

  constructor(db: Database.Database) {
    this.stmts = {
      insert: db.prepare(
        `INSERT INTO versions (id, doc_id, parent_id, kind, label, md_sha, manifest_sha, edits_json, stats_json, created_at)
         VALUES (@id, @docId, @parentId, @kind, @label, @mdSha, @manifestSha, @editsJson, @statsJson, @createdAt)`,
      ),
      get: db.prepare<[string], VersionRow>(`SELECT ${COLUMNS} FROM versions WHERE id = ?`),
      find: db.prepare<[string, string, string], { id: string }>(
        'SELECT id FROM versions WHERE doc_id = ? AND md_sha = ? AND kind = ? LIMIT 1',
      ),
      findByManifest: db.prepare<[string, string, string], VersionRow>(
        `SELECT ${COLUMNS} FROM versions WHERE doc_id = ? AND manifest_sha = ? AND kind = ?
         ORDER BY created_at, rowid LIMIT 1`,
      ),
      latest: db.prepare<[string], VersionRow>(`SELECT ${COLUMNS} FROM versions WHERE doc_id = ? ${NEWEST} LIMIT 1`),
      list: db.prepare<[string, number], VersionRow>(`SELECT ${COLUMNS} FROM versions WHERE doc_id = ? ${NEWEST} LIMIT ?`),
      count: db.prepare<[string, string], { n: number }>('SELECT COUNT(*) AS n FROM versions WHERE doc_id = ? AND kind = ?'),
    };
  }

  insert(v: NewVersion): void {
    this.stmts.insert.run({
      id: v.id,
      docId: v.docId,
      parentId: v.parentId ?? null,
      kind: v.kind,
      label: v.label ?? null,
      mdSha: v.mdSha,
      manifestSha: v.manifestSha ?? null,
      editsJson: v.editsJson ?? null,
      statsJson: v.statsJson ?? null,
      createdAt: v.createdAt,
    });
  }
  get(id: string): VersionRow | undefined {
    return this.stmts.get.get(id);
  }
  find(docId: string, mdSha: string, kind: VersionKind): string | undefined {
    return this.stmts.find.get(docId, mdSha, kind)?.id;
  }
  findByManifest(docId: string, manifestSha: string, kind: VersionKind): VersionRow | undefined {
    return this.stmts.findByManifest.get(docId, manifestSha, kind);
  }
  latest(docId: string): VersionRow | undefined {
    return this.stmts.latest.get(docId);
  }
  list(docId: string, limit: number): VersionRow[] {
    return this.stmts.list.all(docId, limit);
  }
  count(docId: string, kind: VersionKind): number {
    return this.stmts.count.get(docId, kind)?.n ?? 0;
  }
}

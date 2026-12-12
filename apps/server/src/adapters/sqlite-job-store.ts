import type Database from 'better-sqlite3';
import { ExportMetaSchema, type ExportMeta } from '@snapdoc/contracts';
import type { Job, JobResult, JobState, JobStore, NewJob } from '../ports.js';

interface JobRow {
  id: string;
  doc_id: string;
  version_id: string;
  cache_key: string;
  state: JobState;
  attempt: number;
  max_attempts: number;
  error: string | null;
  cached: number;
  pages: number | null;
  bytes: number | null;
  pdf_sha: string | null;
  render_ms: number | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

function toJob(r: JobRow): Job {
  return {
    id: r.id, docId: r.doc_id, versionId: r.version_id, cacheKey: r.cache_key, state: r.state,
    attempt: r.attempt, maxAttempts: r.max_attempts, error: r.error, cached: r.cached === 1,
    pages: r.pages, bytes: r.bytes, pdfSha: r.pdf_sha, createdAt: r.created_at,
    startedAt: r.started_at, finishedAt: r.finished_at, renderMs: r.render_ms,
  };
}

/**
 * Add the Paper metadata column to a table created before phase 7.5d. Idempotent, and safe when
 * a second connection to the same file adds it first.
 */
function ensureMetaColumn(db: Database.Database): void {
  const columns = db.pragma('table_info(export_jobs)') as { name: string }[];
  if (columns.some((column) => column.name === 'meta_json')) return;
  try {
    db.exec('ALTER TABLE export_jobs ADD COLUMN meta_json TEXT');
  } catch (error) {
    const again = db.pragma('table_info(export_jobs)') as { name: string }[];
    if (!again.some((column) => column.name === 'meta_json')) throw error;
  }
}

/** JobStore on the export_jobs table (store/db.ts). Ordering is by insertion (seq). */
export class SqliteJobStore implements JobStore {
  private readonly s;

  constructor(private readonly db: Database.Database) {
    ensureMetaColumn(db);
    const insert = `INSERT INTO export_jobs
      (id, doc_id, version_id, cache_key, state, max_attempts, cached, pages, bytes, pdf_sha, not_before, created_at, finished_at, meta_json)
      VALUES (@id, @docId, @versionId, @cacheKey, @state, @maxAttempts, @cached, @pages, @bytes, @pdfSha, @createdAt, @createdAt, @finishedAt, @metaJson)`;
    this.s = {
      insert: db.prepare(insert),
      get: db.prepare<[string], JobRow>('SELECT * FROM export_jobs WHERE id = ?'),
      meta: db.prepare<[string], { meta_json: string | null }>('SELECT meta_json FROM export_jobs WHERE id = ?'),
      recent: db.prepare<[number], JobRow>('SELECT * FROM export_jobs ORDER BY seq DESC LIMIT ?'),
      recentOf: db.prepare<[string, number], JobRow>('SELECT * FROM export_jobs WHERE doc_id = ? ORDER BY seq DESC LIMIT ?'),
      findActive: db.prepare<[string], JobRow>(
        "SELECT * FROM export_jobs WHERE cache_key = ? AND state IN ('queued', 'rendering') ORDER BY seq LIMIT 1",
      ),
      lastDone: db.prepare<[string], JobRow>(
        "SELECT * FROM export_jobs WHERE cache_key = ? AND state = 'done' ORDER BY seq DESC LIMIT 1",
      ),
      counts: db.prepare<[], { state: JobState; n: number }>(
        "SELECT state, COUNT(*) AS n FROM export_jobs WHERE state IN ('queued', 'rendering') GROUP BY state",
      ),
      next: db.prepare<[string], { id: string }>(
        "SELECT id FROM export_jobs WHERE state = 'queued' AND not_before <= ? ORDER BY seq LIMIT 1",
      ),
      claim: db.prepare(
        "UPDATE export_jobs SET state = 'rendering', attempt = attempt + 1, started_at = ? WHERE id = ? AND state = 'queued'",
      ),
      retry: db.prepare("UPDATE export_jobs SET state = 'queued', error = ?, not_before = ? WHERE id = ?"),
      complete: db.prepare(
        `UPDATE export_jobs SET state = 'done', error = NULL, pages = @pages, bytes = @bytes, pdf_sha = @pdfSha,
         render_ms = @renderMs, finished_at = @finishedAt WHERE id = @id`,
      ),
      fail: db.prepare("UPDATE export_jobs SET state = 'failed', error = ?, finished_at = ? WHERE id = ?"),
      requeue: db.prepare("UPDATE export_jobs SET state = 'queued', not_before = ? WHERE state = 'rendering'"),
      nextRunnable: db.prepare<[], { t: string | null }>(
        "SELECT MIN(not_before) AS t FROM export_jobs WHERE state = 'queued'",
      ),
    };
  }

  private must(jobId: string): Job {
    const row = this.s.get.get(jobId);
    if (!row) throw new Error(`No export job ${jobId}`);
    return toJob(row);
  }

  insert(job: NewJob): Job {
    const { meta, ...fields } = job;
    this.s.insert.run({
      ...fields, metaJson: meta ? JSON.stringify(meta) : null,
      state: 'queued', cached: 0, pages: null, bytes: null, pdfSha: null, finishedAt: null,
    });
    return this.must(job.id);
  }

  insertCached(job: NewJob, result: JobResult, finishedAt: string): Job {
    const { meta, ...fields } = job;
    this.s.insert.run({
      ...fields, metaJson: meta ? JSON.stringify(meta) : null,
      state: 'done', cached: 1, pages: result.pages, bytes: result.bytes, pdfSha: result.pdfSha, finishedAt,
    });
    return this.must(job.id);
  }

  get(jobId: string): Job | undefined {
    const row = this.s.get.get(jobId);
    return row && toJob(row);
  }

  metaOf(jobId: string): ExportMeta | undefined {
    const json = this.s.meta.get(jobId)?.meta_json;
    if (!json) return undefined;
    try {
      const parsed = ExportMetaSchema.safeParse(JSON.parse(json));
      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined;
    }
  }

  recent(limit: number, docId?: string): Job[] {
    const rows = docId === undefined ? this.s.recent.all(limit) : this.s.recentOf.all(docId, limit);
    return rows.map(toJob);
  }

  findActive(cacheKey: string): Job | undefined {
    const row = this.s.findActive.get(cacheKey);
    return row && toJob(row);
  }

  lastDone(cacheKey: string): Job | undefined {
    const row = this.s.lastDone.get(cacheKey);
    return row && toJob(row);
  }

  counts(): { queued: number; rendering: number } {
    const out = { queued: 0, rendering: 0 };
    for (const { state, n } of this.s.counts.all()) {
      if (state === 'queued' || state === 'rendering') out[state] = n;
    }
    return out;
  }

  claimNext(now: string): Job | undefined {
    return this.db.transaction(() => {
      const next = this.s.next.get(now);
      if (!next) return undefined;
      this.s.claim.run(now, next.id);
      return this.must(next.id);
    })();
  }

  retry(jobId: string, error: string, notBefore: string): Job {
    this.s.retry.run(error, notBefore, jobId);
    return this.must(jobId);
  }

  complete(jobId: string, result: JobResult, finishedAt: string): Job {
    this.s.complete.run({ id: jobId, ...result, finishedAt });
    return this.must(jobId);
  }

  fail(jobId: string, error: string, finishedAt: string): Job {
    this.s.fail.run(error, finishedAt, jobId);
    return this.must(jobId);
  }

  requeueRendering(now = ''): number {
    return this.s.requeue.run(now).changes;
  }

  nextRunnableAt(): string | undefined {
    return this.s.nextRunnable.get()?.t ?? undefined;
  }
}

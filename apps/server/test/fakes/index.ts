/**
 * In-memory fakes for the phase 4 ports. Each one follows the port's documented contract, so
 * the core (ExportQueue, services) can be tested without SQLite, the file system or Chromium.
 * MemoryEventStream lives in src/adapters because production uses it too.
 */
import type {
  BrowserStatus, EnqueueInput, ExportFiles, Job, JobQueue, JobResult, JobStore, NewJob, QueueStats,
  RenderInput, RenderedPdf, Renderer,
} from '../../src/ports.js';

export { MemoryEventStream } from '../../src/adapters/memory-event-stream.js';

interface Row extends Job {
  notBefore: string;
  seq: number;
}

const strip = ({ notBefore: _n, seq: _s, ...job }: Row): Job => ({ ...job });

export class MemoryJobStore implements JobStore {
  private readonly rows = new Map<string, Row>();
  private seq = 0;

  private row(jobId: string): Row {
    const found = this.rows.get(jobId);
    if (!found) throw new Error(`No job ${jobId}`);
    return found;
  }

  private add(job: NewJob, extra: Partial<Job>): Job {
    const row: Row = {
      ...job, state: 'queued', attempt: 0, error: null, cached: false, pages: null, bytes: null, pdfSha: null,
      startedAt: null, finishedAt: null, renderMs: null, ...extra, notBefore: job.createdAt, seq: this.seq++,
    };
    this.rows.set(job.id, row);
    return strip(row);
  }

  insert(job: NewJob): Job {
    return this.add(job, {});
  }

  insertCached(job: NewJob, result: JobResult, finishedAt: string): Job {
    return this.add(job, { state: 'done', cached: true, ...result, finishedAt });
  }

  get(jobId: string): Job | undefined {
    const found = this.rows.get(jobId);
    return found && strip(found);
  }

  private ordered(): Row[] {
    return [...this.rows.values()].sort((a, b) => a.seq - b.seq);
  }

  recent(limit: number, docId?: string): Job[] {
    return this.ordered().reverse().filter((r) => docId === undefined || r.docId === docId).slice(0, limit).map(strip);
  }

  findActive(cacheKey: string): Job | undefined {
    const found = this.ordered().find((r) => r.cacheKey === cacheKey && (r.state === 'queued' || r.state === 'rendering'));
    return found && strip(found);
  }

  lastDone(cacheKey: string): Job | undefined {
    const found = this.ordered().reverse().find((r) => r.cacheKey === cacheKey && r.state === 'done');
    return found && strip(found);
  }

  counts(): { queued: number; rendering: number } {
    let queued = 0;
    let rendering = 0;
    for (const r of this.rows.values()) {
      if (r.state === 'queued') queued++;
      else if (r.state === 'rendering') rendering++;
    }
    return { queued, rendering };
  }

  claimNext(now: string): Job | undefined {
    const next = this.ordered().find((r) => r.state === 'queued' && r.notBefore <= now);
    if (!next) return undefined;
    Object.assign(next, { state: 'rendering', attempt: next.attempt + 1, startedAt: now });
    return strip(next);
  }

  retry(jobId: string, error: string, notBefore: string): Job {
    const r = this.row(jobId);
    Object.assign(r, { state: 'queued', error, notBefore });
    return strip(r);
  }

  complete(jobId: string, result: JobResult, finishedAt: string): Job {
    const r = this.row(jobId);
    Object.assign(r, { state: 'done', error: null, ...result, finishedAt });
    return strip(r);
  }

  fail(jobId: string, error: string, finishedAt: string): Job {
    const r = this.row(jobId);
    Object.assign(r, { state: 'failed', error, finishedAt });
    return strip(r);
  }

  requeueRendering(now = ''): number {
    let n = 0;
    for (const r of this.rows.values()) {
      if (r.state === 'rendering') {
        Object.assign(r, { state: 'queued', notBefore: now });
        n++;
      }
    }
    return n;
  }

  nextRunnableAt(): string | undefined {
    const times = [...this.rows.values()].filter((r) => r.state === 'queued').map((r) => r.notBefore).sort();
    return times[0];
  }
}

export class MemoryExportFiles implements ExportFiles {
  readonly files = new Map<string, Buffer>();
  writes = 0;
  async has(cacheKey: string): Promise<boolean> {
    return this.files.has(cacheKey);
  }
  async write(cacheKey: string, bytes: Buffer): Promise<void> {
    this.writes++;
    this.files.set(cacheKey, Buffer.from(bytes));
  }
  async read(cacheKey: string): Promise<Buffer | undefined> {
    return this.files.get(cacheKey);
  }
}

export type FakeBehaviour = 'ok' | 'fail' | 'hang';

/**
 * A renderer whose calls the test controls. By default every render resolves after `delayMs`
 * with a PDF whose bytes depend only on the input (so equal inputs give equal bytes).
 * `plan` sets the behaviour of the next calls in order; afterwards `ok`.
 */
export class FakeRenderer implements Renderer {
  readonly version = 'fake-1';
  readonly calls: RenderInput[] = [];
  readonly plan: FakeBehaviour[] = [];
  active = 0;
  peakActive = 0;
  closed = false;
  constructor(public delayMs = 5) {}

  async renderPdf(input: RenderInput): Promise<RenderedPdf> {
    this.calls.push(input);
    const behaviour = this.plan.shift() ?? 'ok';
    this.active++;
    this.peakActive = Math.max(this.peakActive, this.active);
    try {
      if (behaviour === 'hang') await new Promise<never>(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, this.delayMs));
      if (behaviour === 'fail') throw new Error('Target page, context or browser has been closed\nBrowser logs: ...');
      return { bytes: Buffer.from(`%PDF-fake ${input.docId} ${input.createdAt} ${input.markdown.length}`), pages: 1 };
    } finally {
      this.active--;
    }
  }

  status(): BrowserStatus {
    return { state: this.calls.length > 0 ? 'up' : 'idle', launches: this.calls.length > 0 ? 1 : 0, pid: null };
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

/** A JobQueue that only records what it was asked, for route tests that do not need the real queue. */
export class FakeJobQueue implements JobQueue {
  readonly enqueued: EnqueueInput[] = [];
  readonly jobs = new Map<string, Job>();
  full = false;
  async enqueue(input: EnqueueInput): Promise<Job> {
    this.enqueued.push(input);
    if (this.full) {
      const { DomainError } = await import('../../src/services/errors.js');
      throw new DomainError('queue_full', 'The export queue is full');
    }
    const job: Job = {
      id: `job-${this.enqueued.length}`, docId: input.docId, versionId: input.versionId, cacheKey: input.cacheKey,
      state: 'queued', attempt: 0, maxAttempts: 3, error: null, cached: false, pages: null, bytes: null,
      pdfSha: null, createdAt: new Date(0).toISOString(), startedAt: null, finishedAt: null, renderMs: null,
    };
    this.jobs.set(job.id, job);
    return job;
  }
  get(jobId: string): Job | undefined {
    return this.jobs.get(jobId);
  }
  recent(limit: number, docId?: string): Job[] {
    return [...this.jobs.values()].reverse().filter((j) => docId === undefined || j.docId === docId).slice(0, limit);
  }
  stats(): QueueStats {
    return { queued: this.jobs.size, running: 0, concurrency: 3, maxQueued: 200 };
  }
  start(): void {}
  async stop(): Promise<void> {}
}

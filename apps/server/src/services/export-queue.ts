/**
 * The export queue: a use case over ports only (JobStore, ExportFiles, EventStream, Renderer).
 *
 * N slots (default 3) share one renderer; each attempt has a deadline; a failed attempt is
 * retried with backoff up to maxAttempts in total; jobs left rendering by a dead process are
 * requeued on start. The store is the source of truth, so a restart loses nothing.
 */
import { MAX_QUEUED_EXPORTS } from '@snapdoc/contracts';
import { sha256 } from '../hash.js';
import type {
  Clock, EnqueueInput, EventStream, ExportFiles, Ids, Job, JobQueue, JobStore, QueueStats,
  RenderInput, Renderer,
} from '../ports.js';
import { DomainError } from './errors.js';

export interface ExportQueueOptions {
  /** Attempts rendering at once. Default 3 (EXPORT_CONCURRENCY). */
  concurrency?: number;
  /** Queued jobs accepted before enqueue throws queue_full. Default 200. */
  maxQueued?: number;
  /** Attempts per job, first one included. Default 3 (two retries). */
  maxAttempts?: number;
  /** Deadline of one attempt. Default 60 s. */
  timeoutMs?: number;
  /** Delay before retrying after failed attempt n (1-based). Default 500 ms * 2^(n-1). */
  backoffMs?: (attempt: number) => number;
}

export interface ExportQueueDeps {
  store: JobStore;
  files: ExportFiles;
  events: EventStream;
  renderer: Renderer;
  clock: Clock;
  ids: Ids;
  /** Build the render input of a committed version. */
  loadInput: (versionId: string) => RenderInput | Promise<RenderInput>;
  log?: (message: string) => void;
}

/** An attempt that passed its deadline. */
export class ExportTimeoutError extends Error {
  override readonly name = 'ExportTimeoutError';
  constructor(readonly timeoutMs: number) {
    super(`Render did not finish within ${timeoutMs < 1000 ? `${timeoutMs} ms` : `${Math.round(timeoutMs / 1000)} s`}`);
  }
}

/** First line of an error, capped: Playwright errors carry pages of browser logs. */
export function readableError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const line = text.split('\n').find((part) => part.trim() !== '')?.trim() ?? 'Unknown error';
  return line.length > 300 ? `${line.slice(0, 297)}...` : line;
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new ExportTimeoutError(ms)), ms);
  });
  void work.catch(() => undefined);
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

export class ExportQueue implements JobQueue {
  readonly concurrency: number;
  readonly maxQueued: number;
  readonly maxAttempts: number;
  readonly timeoutMs: number;
  private readonly backoffMs: (attempt: number) => number;
  private readonly running = new Map<string, Promise<void>>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private started = false;
  private stopped = false;

  constructor(private readonly deps: ExportQueueDeps, options: ExportQueueOptions = {}) {
    this.concurrency = options.concurrency ?? 3;
    this.maxQueued = options.maxQueued ?? MAX_QUEUED_EXPORTS;
    this.maxAttempts = options.maxAttempts ?? 3;
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.backoffMs = options.backoffMs ?? ((attempt) => 500 * 2 ** (attempt - 1));
    if (!(this.concurrency >= 1)) throw new Error('concurrency must be at least 1');
    void this.abandoned.catch(() => undefined);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const requeued = this.deps.store.requeueRendering(this.deps.clock.now().toISOString());
    if (requeued > 0) this.deps.log?.(`Requeued ${requeued} export job(s) interrupted by a restart`);
    this.pump();
  }

  stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    // Attempts stop waiting at once (their renders are abandoned to renderer.close()); no store writes follow.
    this.abandon();
    return Promise.allSettled([...this.running.values()]).then(() => undefined);
  }

  private abandon: () => void = () => undefined;
  private readonly abandoned = new Promise<never>((_resolve, reject) => {
    this.abandon = () => reject(new Error('Export queue stopped'));
  });

  get(jobId: string): Job | undefined {
    return this.deps.store.get(jobId);
  }

  recent(limit: number, docId?: string): Job[] {
    return this.deps.store.recent(limit, docId);
  }

  stats(): QueueStats {
    const { queued } = this.deps.store.counts();
    return { queued, running: this.running.size, concurrency: this.concurrency, maxQueued: this.maxQueued };
  }

  async enqueue({ docId, versionId, cacheKey, force, meta }: EnqueueInput): Promise<Job> {
    if (this.stopped) throw new Error('Export queue is stopped');
    const { store, files, clock, ids } = this.deps;
    // The metadata is frozen here, with the job row: the render reads it back from the store.
    const fresh = () => ({
      id: ids.uuid(), docId, versionId, cacheKey, maxAttempts: this.maxAttempts, createdAt: clock.now().toISOString(),
      ...(meta ? { meta } : {}),
    });
    if (!force) {
      const done = store.lastDone(cacheKey);
      if (done && done.pages !== null && done.bytes !== null && done.pdfSha !== null && await files.has(cacheKey)) {
        const job = store.insertCached(fresh(), {
          pages: done.pages, bytes: done.bytes, pdfSha: done.pdfSha, renderMs: null,
        }, clock.now().toISOString());
        this.publish(job);
        return job;
      }
      // No await from here on: the dedupe check and the insert cannot interleave with another enqueue.
      const active = store.findActive(cacheKey);
      if (active) return active;
    }
    if (store.counts().queued >= this.maxQueued) {
      throw new DomainError('queue_full', `The export queue is full (${this.maxQueued} waiting); try again shortly`);
    }
    const job = store.insert(fresh());
    this.publish(job);
    this.pump();
    return job;
  }

  private publish(job: Job): void {
    this.deps.events.publish({ type: 'job', job });
  }

  private pump(): void {
    if (!this.started || this.stopped) return;
    while (this.running.size < this.concurrency) {
      const job = this.deps.store.claimNext(this.deps.clock.now().toISOString());
      if (!job) break;
      this.publish(job);
      const attempt = this.run(job).finally(() => {
        this.running.delete(job.id);
        this.pump();
      });
      this.running.set(job.id, attempt);
    }
    this.armRetryTimer();
  }

  /** Wake up when the earliest backed-off job becomes runnable. */
  private armRetryTimer(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.running.size >= this.concurrency) return;
    const next = this.deps.store.nextRunnableAt();
    if (next === undefined) return;
    const wait = Math.max(0, Date.parse(next) - this.deps.clock.now().getTime());
    this.timer = setTimeout(() => this.pump(), wait);
    this.timer.unref?.();
  }

  private async run(job: Job): Promise<void> {
    const { store, files, renderer, clock, loadInput } = this.deps;
    const startedAt = performance.now();
    try {
      // The version supplies the content; the job supplies the metadata frozen when it was accepted.
      const work = (async () => {
        const input = await loadInput(job.versionId);
        const meta = store.metaOf(job.id);
        return renderer.renderPdf(meta ? { ...input, meta } : input);
      })();
      void work.catch(() => undefined);
      const pdf = await withTimeout(Promise.race([work, this.abandoned]), this.timeoutMs);
      const renderMs = Math.round(performance.now() - startedAt);
      await files.write(job.cacheKey, pdf.bytes);
      if (this.stopped) return;
      this.publish(store.complete(job.id, {
        pages: pdf.pages, bytes: pdf.bytes.length, pdfSha: pdf.sha256 ?? sha256(pdf.bytes), renderMs,
      }, clock.now().toISOString()));
    } catch (error) {
      // After stop the store may be closed; the job stays rendering and is requeued on next start.
      if (this.stopped) return;
      const message = readableError(error);
      if (job.attempt < job.maxAttempts) {
        const notBefore = new Date(clock.now().getTime() + this.backoffMs(job.attempt)).toISOString();
        this.deps.log?.(`Export ${job.id} attempt ${job.attempt} failed, retrying: ${message}`);
        this.publish(store.retry(job.id, message, notBefore));
      } else {
        this.deps.log?.(`Export ${job.id} failed after ${job.attempt} attempts: ${message}`);
        this.publish(store.fail(job.id, message, clock.now().toISOString()));
      }
    }
  }
}

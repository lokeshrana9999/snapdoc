/**
 * One shared Server-Sent Events stream per tab (GET /api/events). Browsers allow six HTTP/1.1
 * connections per host and the editor's saves need them, so every consumer subscribes here
 * instead of opening its own EventSource.
 *
 * The stream is opened lazily on the first subscriber and closed when the last one leaves (after
 * `closeDelayMs`, so a document switch that unsubscribes and resubscribes keeps the connection).
 * EventSource reconnects by itself after a dropped connection; the server replays its most recent
 * jobs on every connect, and the store's ordering rules make a replay harmless. When the browser
 * gives up for good (readyState CLOSED, e.g. a non-200 answer) the stream is reopened after a delay
 * as long as someone is still subscribed.
 */
import { api, ExportEventSchema, type ExportJob } from '@snapdoc/contracts';

/** The slice of EventSource this module uses (a fake implements it in tests). */
export interface EventSourceLike {
  readonly readyState: number;
  addEventListener(type: string, listener: (event: { data: unknown }) => void): void;
  close(): void;
}
export type EventSourceCtor = new (url: string) => EventSourceLike;

/** EventSource.CLOSED. */
const CLOSED = 2;
export const REOPEN_DELAY_MS = 3000;

export interface JobEvents {
  /** Call `fn` for every valid job event. Returns the unsubscribe function. */
  subscribe(fn: (job: ExportJob) => void): () => void;
  /** Number of subscribers (for tests and diagnostics). */
  readonly size: number;
}

export interface JobEventsOptions {
  url?: string;
  /** Default: the browser's EventSource, looked up when the stream opens. */
  EventSource?: EventSourceCtor;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  /**
   * After the last subscriber leaves, keep the stream open this long (default 0: close at once).
   * A document switch unsubscribes and resubscribes within a render or two; the delay bridges it,
   * so the connection is not dropped, reopened and its replay applied again.
   */
  closeDelayMs?: number;
}

/** How long the tab's shared stream outlives its last subscriber (see `closeDelayMs`). */
export const SHARED_CLOSE_DELAY_MS = 2000;

/** A job event's data, or null when it is not valid JSON or not an ExportEvent. */
export function parseJobEvent(data: unknown): ExportJob | null {
  if (typeof data !== 'string') return null;
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    return null;
  }
  const parsed = ExportEventSchema.safeParse(raw);
  return parsed.success ? parsed.data.job : null;
}

export function createJobEvents(opts: JobEventsOptions = {}): JobEvents {
  const url = opts.url ?? api.events();
  const setT = opts.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const clearT = opts.clearTimeout ?? ((h) => globalThis.clearTimeout(h as number));
  const subscribers = new Set<(job: ExportJob) => void>();
  let source: EventSourceLike | null = null;
  let reopenTimer: unknown = null;
  let closeTimer: unknown = null;
  const closeDelay = opts.closeDelayMs ?? 0;

  function open(): void {
    const Ctor = opts.EventSource ?? (globalThis as { EventSource?: EventSourceCtor }).EventSource;
    if (!Ctor) return; // not a browser
    const es = new Ctor(url);
    source = es;
    es.addEventListener('job', (event) => {
      if (source !== es) return;
      const job = parseJobEvent(event.data);
      if (!job) return;
      for (const fn of [...subscribers]) fn(job);
    });
    es.addEventListener('error', () => {
      if (source !== es || es.readyState !== CLOSED || reopenTimer !== null) return;
      source = null;
      reopenTimer = setT(() => {
        reopenTimer = null;
        if (subscribers.size > 0 && !source) open();
      }, REOPEN_DELAY_MS);
    });
  }

  function close(): void {
    if (reopenTimer !== null) clearT(reopenTimer);
    reopenTimer = null;
    source?.close();
    source = null;
  }

  function closeSoon(): void {
    if (closeDelay <= 0) return close();
    if (closeTimer !== null) return;
    closeTimer = setT(() => {
      closeTimer = null;
      if (subscribers.size === 0) close();
    }, closeDelay);
  }

  return {
    subscribe(fn) {
      subscribers.add(fn);
      if (closeTimer !== null) {
        // Back before the stream closed: keep it, and its replay is not asked for again.
        clearT(closeTimer);
        closeTimer = null;
      }
      if (!source && reopenTimer === null) open();
      return () => {
        if (!subscribers.delete(fn)) return;
        if (subscribers.size === 0) closeSoon();
      };
    },
    get size() {
      return subscribers.size;
    },
  };
}

let shared: JobEvents | null = null;

/** Subscribe to job events through the tab's single shared stream. */
export function subscribeJobEvents(fn: (job: ExportJob) => void): () => void {
  shared ??= createJobEvents({ closeDelayMs: SHARED_CLOSE_DELAY_MS });
  return shared.subscribe(fn);
}

/**
 * Server-Sent Events transport: turns an EventStream subscription into a text/event-stream
 * response on a raw Node ServerResponse (the route hijacks the Fastify reply first).
 *
 * One stream per browser tab. On open: `retry:` hint, a snapshot of the recent jobs (oldest
 * first, so the last one wins on the client), then every published event. A comment line is
 * sent periodically so proxies keep the connection open. A client that cannot keep up
 * (more than `maxBufferedBytes` waiting in the socket) is dropped; it reconnects and gets a
 * fresh snapshot, so nothing is lost.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { EventStream, ExportEvent, Job } from '../ports.js';

export interface SseOptions {
  /** Heartbeat comment interval. Default 15 s. */
  heartbeatMs?: number;
  /** Close a client whose unsent output exceeds this. Default 1 MB. */
  maxBufferedBytes?: number;
  /** Jobs sent as the snapshot on open. Default 50. */
  snapshotSize?: number;
  /** Reconnect delay suggested to the client. Default 2000 ms. */
  retryMs?: number;
}

export interface SseSource {
  events: EventStream;
  queue: { recent(limit: number): Job[] };
}

export function formatJobEvent(event: ExportEvent): string {
  return `event: job\ndata: ${JSON.stringify(event)}\n\n`;
}

export class SseHub {
  private readonly clients = new Set<() => void>();
  private readonly heartbeatMs: number;
  private readonly maxBufferedBytes: number;
  private readonly snapshotSize: number;
  private readonly retryMs: number;

  constructor(private readonly source: SseSource, options: SseOptions = {}) {
    this.heartbeatMs = options.heartbeatMs ?? 15_000;
    this.maxBufferedBytes = options.maxBufferedBytes ?? 1024 * 1024;
    this.snapshotSize = options.snapshotSize ?? 50;
    this.retryMs = options.retryMs ?? 2000;
  }

  get clientCount(): number {
    return this.clients.size;
  }

  /** Take over the response and stream events until the client goes away or the hub closes. */
  open(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.socket?.setNoDelay(true);

    let closed = false;
    let unsubscribe: (() => void) | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;

    const close = (): void => {
      if (closed) return;
      closed = true;
      unsubscribe?.();
      clearInterval(heartbeat);
      this.clients.delete(close);
      req.off('close', close);
      res.off('close', close);
      res.off('error', close);
      if (!res.writableEnded) res.end();
    };

    const send = (chunk: string): void => {
      if (closed) return;
      try {
        res.write(chunk);
      } catch {
        close();
        return;
      }
      if (res.writableLength > this.maxBufferedBytes) close();
    };

    this.clients.add(close);
    req.on('close', close);
    res.on('close', close);
    res.on('error', close);

    send(`retry: ${this.retryMs}\n\n`);
    // Subscribe before reading the snapshot so no event falls in between; a duplicate is harmless
    // (the client keeps the latest state per job id).
    // send() may close synchronously; nothing may be registered after that, or close() could not undo it.
    if (closed) return;
    unsubscribe = this.source.events.subscribe((event) => send(formatJobEvent(event)));
    for (const job of this.source.queue.recent(this.snapshotSize).reverse()) {
      send(formatJobEvent({ type: 'job', job }));
    }
    if (closed) return;
    heartbeat = setInterval(() => send(': ping\n\n'), this.heartbeatMs);
    heartbeat.unref?.();
  }

  /** End every open stream (server shutdown). */
  closeAll(): void {
    for (const close of [...this.clients]) close();
  }
}

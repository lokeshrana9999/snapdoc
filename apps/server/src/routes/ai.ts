import type { ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { AiRunRequestSchema, api, type AiEvent, type AiStatus } from '@snapdoc/contracts';
import { HttpError } from '../http.js';
import { AiError } from '../ports.js';
import { runAi, type AiRunDeps, type AiStatusService } from '../services/ai.js';
import { DomainError } from '../services/errors.js';
import { aiGuard } from './ai-guard.js';

/**
 * Largest POST /api/ai/run body: 12k characters of selection fit in this even when every one is
 * escaped. A flow body (instruction up to 500 characters plus a diagram of at most a few KiB)
 * fits too; a larger one is answered 413 by the body limit before any parsing.
 */
export const AI_BODY_LIMIT = 96 * 1024;

export interface AiRouteDeps extends AiRunDeps {
  status: AiStatusService;
}

/** Resolve when the response drains or closes, or any signal aborts. */
function drained(res: ServerResponse, signals: AbortSignal[]): Promise<void> {
  return new Promise<void>((resolve) => {
    const done = (): void => {
      res.off('drain', done);
      res.off('close', done);
      for (const signal of signals) signal.removeEventListener('abort', done);
      resolve();
    };
    res.once('drain', done);
    res.once('close', done);
    for (const signal of signals) {
      if (signal.aborted) return done();
      signal.addEventListener('abort', done, { once: true });
    }
  });
}

/**
 * Write events as SSE frames (`data: <JSON>\n\n`) with backpressure, and end the response as soon as
 * the terminal event is written, without waiting for the producer to finish its own teardown
 * (it may still be winding down an agent process). Stops early when the client leaves, the run is
 * aborted, or the run's deadline passes while a write is stalled.
 */
export async function pipeEvents(
  res: ServerResponse,
  events: AsyncIterable<AiEvent>,
  aborted: AbortSignal,
  expired: AbortSignal,
): Promise<void> {
  const write = async (event: AiEvent): Promise<boolean> => {
    if (res.destroyed || res.writableEnded) return false;
    if (!res.write(`data: ${JSON.stringify(event)}\n\n`)) await drained(res, [aborted, expired]);
    return !res.destroyed && !aborted.aborted && !expired.aborted;
  };
  const end = (): void => {
    if (!res.writableEnded && !res.destroyed) res.end();
  };
  try {
    for await (const event of events) {
      if (!(await write(event))) break;
      if (event.type === 'result' || event.type === 'error') end();
    }
  } finally {
    end();
  }
}

/**
 * GET  /api/ai/status          the provider's availability
 * POST /api/ai/status/refresh  re-probe (the service throttles it)
 * POST /api/ai/run             one AI run as text/event-stream (see the contract in @snapdoc/contracts)
 * Every route is behind the local-request guard.
 */
export function aiRoutes(app: FastifyInstance, deps: AiRouteDeps): void {
  const { port } = deps;
  /** Controllers of runs in flight (queued or streaming); aborted at shutdown. */
  const active = new Set<AbortController>();
  let closing = false;

  app.get(api.ai.status(), { onRequest: aiGuard }, async (_req, reply): Promise<AiStatus> => {
    void reply.header('Cache-Control', 'no-store');
    return deps.status.current();
  });

  app.post(api.ai.refresh(), { onRequest: aiGuard }, async (_req, reply): Promise<AiStatus> => {
    void reply.header('Cache-Control', 'no-store');
    return deps.status.refresh();
  });

  app.post<{ Body: unknown }>(api.ai.run(), { bodyLimit: AI_BODY_LIMIT, onRequest: aiGuard }, async (req, reply) => {
    const parsed = AiRunRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(
        400,
        'invalid_body',
        'Body must be {"feature": "rewrite"|"shorten"|"fix_grammar"|"steps", "selection": string}, '
        + '{"feature": "flowGenerate", "instruction": string} or {"feature": "flowChange", "instruction": string, "graph": object}',
      );
    }

    // Created before phase 1 so a client that leaves while queued frees its place.
    const controller = new AbortController();
    active.add(controller);
    const res = reply.raw;
    const abort = (): void => controller.abort();
    const onClose = (): void => {
      if (!res.writableEnded) controller.abort();
    };
    res.once('close', onClose);
    req.raw.once('aborted', abort);
    res.on('error', abort);
    // The client may have gone, or shutdown begun, before these listeners existed.
    if (res.destroyed || req.raw.destroyed || closing) controller.abort();
    const cleanup = (): void => {
      res.off('close', onClose);
      req.raw.off('aborted', abort);
      res.off('error', abort);
      active.delete(controller);
    };

    let run;
    try {
      run = await runAi(deps, parsed.data, controller.signal);
    } catch (err) {
      cleanup();
      if (err instanceof AiError && err.code === 'canceled') {
        if (res.destroyed) {
          reply.hijack(); // the client is gone: nothing to answer
          return reply;
        }
        throw new DomainError('ai_unavailable', 'The server is shutting down'); // aborted by preClose
      }
      throw err; // DomainError: 413, 429, 503 through the normal error handler
    }

    reply.hijack();
    try {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        // One stream per connection: closing after the end frees the socket at once (and lets shutdown finish).
        Connection: 'close',
        'X-Accel-Buffering': 'no',
      });
      res.socket?.setNoDelay?.(true);
      res.flushHeaders();
      await pipeEvents(res, run.events, controller.signal, run.expired);
    } catch (err) {
      // A broken socket: the run is stopped below and there is nobody to tell. Name only: messages may carry text.
      req.log.debug({ error: err instanceof Error ? err.name : 'unknown' }, 'ai stream ended early');
    } finally {
      run.close();
      cleanup();
      if (!res.writableEnded && !res.destroyed) res.end();
    }
    return reply;
  });

  // Hijacked sockets are never idle, so Fastify's close would wait for them forever.
  app.addHook('preClose', async () => {
    closing = true;
    for (const controller of active) controller.abort();
    await deps.port.dispose(); // kills any agent process even if an adapter ignores the signal
  });
  app.addHook('onClose', async () => {
    await port.dispose();
  });
}

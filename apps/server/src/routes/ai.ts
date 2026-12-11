import type { ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { AiRunRequestSchema, api, type AiEvent, type AiStatus } from '@snapdoc/contracts';
import { HttpError } from '../http.js';
import { AiError } from '../ports.js';
import { runAi, type AiRunDeps } from '../services/ai.js';
import { DomainError } from '../services/errors.js';
import { aiGuard } from './ai-guard.js';

/** Largest POST /api/ai/run body: 12k characters of selection fit in this even when every one is escaped. */
export const AI_BODY_LIMIT = 96 * 1024;
/** A forced re-probe of the provider is allowed at most this often. */
export const AI_REFRESH_MIN_INTERVAL_MS = 5_000;

export interface AiRouteDeps extends AiRunDeps {
  /** Override for tests. */
  refreshMinIntervalMs?: number;
}

/** Resolve when the response drains, closes, or the signal aborts. */
function drained(res: ServerResponse, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    const done = (): void => {
      res.off('drain', done);
      res.off('close', done);
      signal.removeEventListener('abort', done);
      resolve();
    };
    res.once('drain', done);
    res.once('close', done);
    signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * GET  /api/ai/status          the provider's availability
 * POST /api/ai/status/refresh  re-probe (at most once per 5 s)
 * POST /api/ai/run             one AI run as text/event-stream (see the contract in @snapdoc/contracts)
 * Every route is behind the local-request guard.
 */
export function aiRoutes(app: FastifyInstance, deps: AiRouteDeps): void {
  const { port } = deps;
  const minInterval = deps.refreshMinIntervalMs ?? AI_REFRESH_MIN_INTERVAL_MS;
  let lastForced = Number.NEGATIVE_INFINITY;
  /** Controllers of runs in flight (queued or streaming); aborted at shutdown. */
  const active = new Set<AbortController>();

  app.get(api.ai.status(), { onRequest: aiGuard }, async (_req, reply): Promise<AiStatus> => {
    void reply.header('Cache-Control', 'no-store');
    return port.status();
  });

  app.post(api.ai.refresh(), { onRequest: aiGuard }, async (_req, reply): Promise<AiStatus> => {
    void reply.header('Cache-Control', 'no-store');
    const now = deps.clock.now().getTime();
    if (now - lastForced < minInterval) return port.status();
    lastForced = now;
    return port.status({ force: true });
  });

  app.post<{ Body: unknown }>(api.ai.run(), { bodyLimit: AI_BODY_LIMIT, onRequest: aiGuard }, async (req, reply) => {
    const parsed = AiRunRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, 'invalid_body', 'Body must be {"feature": "rewrite"|"shorten"|"fix_grammar"|"steps", "selection": string}');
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
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.socket?.setNoDelay?.(true);
      res.flushHeaders();

      const write = async (event: AiEvent): Promise<boolean> => {
        if (res.destroyed || res.writableEnded) return false;
        if (!res.write(`data: ${JSON.stringify(event)}\n\n`)) await drained(res, controller.signal);
        return !res.destroyed;
      };
      for await (const event of run.events) {
        if (!(await write(event))) break;
      }
    } catch (err) {
      // A broken socket: the run is stopped below and there is nobody to tell. Name only: messages may carry text.
      req.log.debug({ error: err instanceof Error ? err.name : 'unknown' }, 'ai stream ended early');
    } finally {
      controller.abort();
      run.close();
      cleanup();
      if (!res.writableEnded && !res.destroyed) res.end();
    }
    return reply;
  });

  // Hijacked sockets are never idle, so Fastify's close would wait for them forever.
  app.addHook('preClose', async () => {
    for (const controller of active) controller.abort();
  });
  app.addHook('onClose', async () => {
    await port.dispose();
  });
}

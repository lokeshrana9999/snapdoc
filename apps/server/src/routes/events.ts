import type { FastifyInstance } from 'fastify';
import { api } from '@snapdoc/contracts';
import { SseHub, type SseOptions } from '../adapters/sse-transport.js';
import type { AppDeps } from '../ports.js';

/** GET /api/events: job updates as Server-Sent Events (see ExportEventSchema in the contracts). */
export function eventRoutes(app: FastifyInstance, deps: AppDeps, options: SseOptions = {}): void {
  const hub = new SseHub(deps, options);

  // No automatic HEAD route: a hijacked HEAD response is never flushed, so a probe would hang.
  app.get(api.events(), { exposeHeadRoute: false }, (req, reply) => {
    reply.hijack();
    hub.open(req.raw, reply.raw);
  });

  // Hijacked sockets are not idle, so Fastify's close would wait for them forever.
  app.addHook('preClose', async () => {
    hub.closeAll();
  });
}

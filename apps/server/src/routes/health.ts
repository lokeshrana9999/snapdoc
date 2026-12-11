import type { FastifyInstance } from 'fastify';
import { api, type Health } from '@snapdoc/contracts';
import type { AppDeps } from '../ports.js';
import { listLiveDocs } from '../services/docs.js';

export function healthRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get<{ Querystring: { markLag?: string } }>(api.health(), async (req): Promise<Health> => {
    const sinceMark = deps.lag.sinceMark();
    if (req.query.markLag === '1') deps.lag.mark();
    return {
      ok: true,
      uptimeS: process.uptime(),
      docs: listLiveDocs(deps).length,
      queue: deps.queue.stats(),
      eventLoopLagMs: deps.lag.sample(),
      eventLoopLagSinceMarkMs: sinceMark,
      browser: deps.renderer?.status?.() ?? { state: 'idle', launches: 0, pid: null },
      memoryRssMb: Math.round(process.memoryUsage.rss() / 1048576),
    };
  });
}

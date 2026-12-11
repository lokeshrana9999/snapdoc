import type { FastifyInstance } from 'fastify';
import { api, type Health } from '@snapdoc/contracts';
import type { AppDeps } from '../ports.js';
import { listLiveDocs } from '../services/docs.js';

export function healthRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get(api.health(), async (): Promise<Health> => ({
    ok: true,
    uptimeS: process.uptime(),
    docs: listLiveDocs(deps).length,
    queue: deps.queue.stats(),
    eventLoopLagMs: deps.lag.sample(),
    browser: deps.renderer?.status?.() ?? { state: 'idle', launches: 0, pid: null },
    memoryRssMb: Math.round(process.memoryUsage.rss() / 1048576),
  }));
}

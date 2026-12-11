import type { FastifyInstance } from 'fastify';
import { api, type Health } from '@snapdoc/contracts';
import type { Deps } from '../ports.js';
import { listLiveDocs } from '../services/docs.js';

export function healthRoutes(app: FastifyInstance, deps: Deps): void {
  app.get(api.health(), async (): Promise<Health> => ({
    ok: true,
    uptimeS: process.uptime(),
    docs: listLiveDocs(deps).length,
  }));
}

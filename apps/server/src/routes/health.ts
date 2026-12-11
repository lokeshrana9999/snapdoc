import type { FastifyInstance } from 'fastify';
import { api, type Health } from '@snapdoc/contracts';
import { listLiveDocs, type AppContext } from '../context.js';

export function healthRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get(api.health(), async (): Promise<Health> => ({
    ok: true,
    uptimeS: process.uptime(),
    docs: listLiveDocs(ctx).length,
  }));
}

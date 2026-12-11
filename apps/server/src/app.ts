import { existsSync } from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { ApiError } from '@snapdoc/contracts';
import { makeContext } from './context.js';
import { installErrorHandling } from './http.js';
import { docsRoutes } from './routes/docs.js';
import { editRoutes } from './routes/edits.js';
import { healthRoutes } from './routes/health.js';
import { imageRoutes } from './routes/images.js';
import { seedAndReconcile } from './seed.js';
import { openDb, Repo } from './store/db.js';

export interface BuildAppOptions {
  dataDir: string;
  seedDir: string;
  /** Built web app; served with SPA fallback when the folder exists. */
  webDist?: string;
  /** Default: on, except when NODE_ENV=test. */
  logger?: boolean;
}

/** JSON bodies carry markdown (up to 5M chars, up to 4 bytes each in UTF-8, plus escapes). */
const JSON_BODY_LIMIT = 32 * 1024 * 1024;

export function buildApp(opts: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger: opts.logger ?? process.env.NODE_ENV !== 'test',
    bodyLimit: JSON_BODY_LIMIT,
  });
  installErrorHandling(app);

  const db = openDb(path.join(opts.dataDir, 'app.db'));
  const ctx = makeContext(opts.dataDir, new Repo(db));
  app.addHook('onClose', async () => {
    db.close();
  });
  seedAndReconcile(ctx, opts.seedDir, (msg) => app.log.warn(msg));

  healthRoutes(app, ctx);
  docsRoutes(app, ctx);
  imageRoutes(app, ctx);
  editRoutes(app, ctx);

  const serveWeb = opts.webDist !== undefined && existsSync(path.join(opts.webDist, 'index.html'));
  if (serveWeb && opts.webDist) {
    void app.register(fastifyStatic, { root: path.resolve(opts.webDist), wildcard: false });
  }
  app.setNotFoundHandler((req, reply) => {
    const isApi = req.url === '/api' || req.url.startsWith('/api/');
    if (serveWeb && req.method === 'GET' && !isApi) return reply.sendFile('index.html');
    const body: ApiError = { error: 'not_found', message: `No route for ${req.method} ${req.url.split('?')[0]}` };
    return reply.status(404).send(body);
  });

  return app;
}

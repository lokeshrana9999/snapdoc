import { existsSync } from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { ApiError } from '@snapdoc/contracts';
import { FsDocFiles } from './adapters/fs-doc-files.js';
import { FsExportFiles } from './adapters/fs-export-files.js';
import { FsImageFiles } from './adapters/fs-image-files.js';
import { MemoryEventStream } from './adapters/memory-event-stream.js';
import { WorkerRenderer } from './adapters/worker-renderer.js';
import { SqliteJobStore } from './adapters/sqlite-job-store.js';
import { SqliteRepo } from './adapters/sqlite-repo.js';
import { cryptoIds, nodeLagMonitor, systemClock } from './adapters/system.js';
import { installErrorHandling } from './http.js';
import type { AppDeps, Clock, Deps, Ids, Renderer } from './ports.js';
import { docsRoutes } from './routes/docs.js';
import { editRoutes } from './routes/edits.js';
import { eventRoutes } from './routes/events.js';
import { exportRoutes } from './routes/exports.js';
import { healthRoutes } from './routes/health.js';
import { imageRoutes } from './routes/images.js';
import { reconcileDocs } from './services/docs.js';
import { versionRenderInput } from './services/export.js';
import { ExportQueue, type ExportQueueOptions } from './services/export-queue.js';
import { openDb, openJobsDb } from './store/db.js';

export interface BuildAppOptions {
  dataDir: string;
  seedDir: string;
  /** Built web app; served with SPA fallback when the folder exists. */
  webDist?: string;
  /** Default: on, except when NODE_ENV=test. */
  logger?: boolean;
  clock?: Clock;
  ids?: Ids;
  renderer?: Renderer;
  /** Queue tuning; concurrency defaults to EXPORT_CONCURRENCY or 3. */
  queue?: ExportQueueOptions;
  /** Start Chromium and the print pipeline at boot instead of on the first export. Default off. */
  warmRenderer?: boolean;
}

/** JSON bodies carry markdown (up to 5M chars, up to 4 bytes each in UTF-8, plus escapes). */
const JSON_BODY_LIMIT = 32 * 1024 * 1024;

function envConcurrency(): number | undefined {
  const raw = Number(process.env.EXPORT_CONCURRENCY);
  return Number.isInteger(raw) && raw >= 1 ? raw : undefined;
}

export function buildApp(opts: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger: opts.logger ?? process.env.NODE_ENV !== 'test',
    bodyLimit: JSON_BODY_LIMIT,
  });
  installErrorHandling(app);

  const db = openDb(path.join(opts.dataDir, 'app.db'));
  const jobsDb = openJobsDb(path.join(opts.dataDir, 'app.db'));
  const docsDir = path.join(opts.dataDir, 'docs');
  const queueOptions: ExportQueueOptions = { concurrency: envConcurrency(), ...opts.queue };
  const timeoutMs = queueOptions.timeoutMs ?? 60_000;
  const renderer = opts.renderer ?? new WorkerRenderer({ deadlineMs: timeoutMs, warm: opts.warmRenderer });
  const base: Deps = {
    repo: new SqliteRepo(db),
    docs: new FsDocFiles(docsDir),
    images: new FsImageFiles(docsDir),
    clock: opts.clock ?? systemClock,
    ids: opts.ids ?? cryptoIds,
    renderer,
  };
  const events = new MemoryEventStream();
  const exportFiles = new FsExportFiles(path.join(opts.dataDir, 'exports'));
  const lag = nodeLagMonitor();
  const queue = new ExportQueue({
    store: new SqliteJobStore(jobsDb),
    files: exportFiles,
    events,
    renderer,
    clock: base.clock,
    ids: base.ids,
    loadInput: (versionId) => versionRenderInput(base, versionId),
    log: (message) => app.log.warn(message),
  }, { ...queueOptions, timeoutMs });
  const deps: AppDeps = {
    ...base, queue, events, exportFiles, lag, rendererVersion: renderer.version ?? 'unknown',
  };

  app.addHook('onClose', async () => {
    // Stop taking jobs, close the browser (rejects attempts in flight), wait for them, then the db.
    const settled = queue.stop();
    try {
      await renderer.close?.();
      await settled;
    } finally {
      lag.stop();
      jobsDb.close();
      db.close();
    }
  });
  base.docs.seedFrom(opts.seedDir);
  reconcileDocs(base, (msg) => app.log.warn(msg));

  healthRoutes(app, deps);
  docsRoutes(app, deps);
  imageRoutes(app, deps);
  editRoutes(app, deps);
  exportRoutes(app, deps);
  eventRoutes(app, deps);
  app.addHook('onReady', async () => queue.start());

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

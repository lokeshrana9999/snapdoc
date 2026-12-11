import { existsSync } from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { ApiError } from '@snapdoc/contracts';
import { ClaudeCliAdapter } from './adapters/ai-claude-cli.js';
import { FakeAiAdapter } from './adapters/ai-fake.js';
import { NoneAiAdapter } from './adapters/ai-none.js';
import { FsDocFiles } from './adapters/fs-doc-files.js';
import { FsExportFiles } from './adapters/fs-export-files.js';
import { FsImageFiles } from './adapters/fs-image-files.js';
import { MemoryEventStream } from './adapters/memory-event-stream.js';
import { WorkerRenderer } from './adapters/worker-renderer.js';
import { SqliteJobStore } from './adapters/sqlite-job-store.js';
import { SqliteRepo } from './adapters/sqlite-repo.js';
import { cryptoIds, nodeLagMonitor, systemClock } from './adapters/system.js';
import { installErrorHandling } from './http.js';
import type { AiPort, AiTimeouts, AppDeps, Clock, Deps, Ids, Renderer } from './ports.js';
import { aiRoutes } from './routes/ai.js';
import { docsRoutes } from './routes/docs.js';
import { editRoutes } from './routes/edits.js';
import { eventRoutes } from './routes/events.js';
import { exportRoutes } from './routes/exports.js';
import { healthRoutes } from './routes/health.js';
import { imageRoutes } from './routes/images.js';
import { AiLimiter } from './services/ai-limiter.js';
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
  /**
   * Inline AI provider. `null` disables AI; an injected port wins over the environment; otherwise
   * AI_ADAPTER=claude|fake|none decides, and unset means none under tests and the Claude CLI otherwise.
   */
  ai?: AiPort | null;
  /** AI limits, mostly for tests. Defaults: AI_MAX_CONCURRENT (1..4, else 2) running, 2 queued, 20 s wait. */
  aiTuning?: AiTuning;
}

export interface AiTuning {
  running?: number;
  queued?: number;
  maxWaitMs?: number;
  timeouts?: Partial<AiTimeouts>;
  refreshMinIntervalMs?: number;
  /** Model override; default AI_MODEL, else each feature's own. */
  model?: string;
}

/** JSON bodies carry markdown (up to 5M chars, up to 4 bytes each in UTF-8, plus escapes). */
const JSON_BODY_LIMIT = 32 * 1024 * 1024;

function envConcurrency(): number | undefined {
  const raw = Number(process.env.EXPORT_CONCURRENCY);
  return Number.isInteger(raw) && raw >= 1 ? raw : undefined;
}

/** AI_MAX_CONCURRENT clamped to 1..4; 2 when unset or not a number. */
function envAiConcurrency(): number {
  const raw = Number(process.env.AI_MAX_CONCURRENT);
  return Number.isFinite(raw) && raw >= 1 ? Math.min(4, Math.floor(raw)) : 2;
}

const MODEL_ALIAS = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,63}$/;

function selectAi(opts: BuildAppOptions, warn: (message: string) => void): AiPort {
  if (opts.ai === null) return new NoneAiAdapter();
  if (opts.ai) return opts.ai;
  const name = process.env.AI_ADAPTER?.trim().toLowerCase();
  if (!name) {
    return process.env.NODE_ENV === 'test' || process.env.VITEST ? new NoneAiAdapter() : new ClaudeCliAdapter();
  }
  if (name === 'claude') return new ClaudeCliAdapter();
  if (name === 'fake') return new FakeAiAdapter();
  if (name !== 'none') warn(`Unknown AI_ADAPTER "${name.slice(0, 40)}": AI is disabled (use claude, fake or none)`);
  return new NoneAiAdapter();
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

  // Inline AI: constructing an adapter never spawns anything, and nothing here waits on it at boot.
  const tuning = opts.aiTuning ?? {};
  const envModel = process.env.AI_MODEL?.trim();
  if (envModel && !MODEL_ALIAS.test(envModel)) app.log.warn('Ignoring AI_MODEL: not a plain model name');
  aiRoutes(app, {
    port: selectAi(opts, (message) => app.log.warn(message)),
    limiter: new AiLimiter({
      running: tuning.running ?? envAiConcurrency(),
      queued: tuning.queued,
      maxWaitMs: tuning.maxWaitMs,
    }),
    ids: base.ids,
    clock: base.clock,
    model: tuning.model ?? (envModel && MODEL_ALIAS.test(envModel) ? envModel : undefined),
    timeouts: tuning.timeouts,
    refreshMinIntervalMs: tuning.refreshMinIntervalMs,
    log: (record) => app.log.info(record, 'ai run'),
  });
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

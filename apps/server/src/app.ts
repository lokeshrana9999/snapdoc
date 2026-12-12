import { existsSync } from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { ApiError } from '@snapdoc/contracts';
import { ClaudeCliAdapter } from './adapters/ai-claude-cli.js';
import { FakeAiAdapter } from './adapters/ai-fake.js';
import { NoneAiAdapter } from './adapters/ai-none.js';
import { FakeOcrAdapter } from './adapters/ocr-fake.js';
import { NoneOcrAdapter } from './adapters/ocr-none.js';
import { TesseractOcrAdapter } from './adapters/ocr-tesseract.js';
import { FsDocFiles } from './adapters/fs-doc-files.js';
import { FsExportFiles } from './adapters/fs-export-files.js';
import { FsImageFiles } from './adapters/fs-image-files.js';
import { MemoryEventStream } from './adapters/memory-event-stream.js';
import { WorkerRenderer } from './adapters/worker-renderer.js';
import { SqliteJobStore } from './adapters/sqlite-job-store.js';
import { SqliteRepo } from './adapters/sqlite-repo.js';
import { SqliteVersionStore } from './adapters/sqlite-version-store.js';
import { cryptoIds, nodeLagMonitor, systemClock, systemTimers } from './adapters/system.js';
import { installErrorHandling } from './http.js';
import type { AiPort, AiTimeouts, AppDeps, Clock, Deps, Ids, OcrPort, Renderer, Timers } from './ports.js';
import { aiRoutes } from './routes/ai.js';
import { docsRoutes } from './routes/docs.js';
import { editRoutes } from './routes/edits.js';
import { eventRoutes } from './routes/events.js';
import { exportRoutes } from './routes/exports.js';
import { healthRoutes } from './routes/health.js';
import { imageRoutes } from './routes/images.js';
import { redactionRoutes } from './routes/redactions.js';
import { versionRoutes } from './routes/versions.js';
import { AiStatusService } from './services/ai.js';
import { AiLimiter } from './services/ai-limiter.js';
import { AutoVersions, DEFAULT_IDLE_MS } from './services/auto-versions.js';
import { recordCurrent } from './services/versions.js';
import { reconcileDocs } from './services/docs.js';
import { versionRenderInput } from './services/export.js';
import { ExportQueue, type ExportQueueOptions } from './services/export-queue.js';
import { RedactionService } from './services/redact/suggest.js';
import { openDb, openJobsDb } from './store/db.js';

export interface BuildAppOptions {
  dataDir: string;
  seedDir: string;
  /** More seed folders installed the same way after `seedDir` (the in-product docs). */
  extraSeedDirs?: string[];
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
  /** Quiet time before an idle auto-version. Default VERSION_IDLE_MS, else 60 s. */
  versionIdleMs?: number;
  timers?: Timers;
  /**
   * OCR for "Suggest redactions". `null` disables it; an injected port wins; otherwise
   * OCR_ADAPTER=tesseract|fake|none decides, and unset means tesseract (local, no network; the
   * worker starts on the first request, never at boot).
   */
  ocr?: OcrPort | null;
}

/** Pick the OCR provider: injected port, else OCR_ADAPTER (tesseract | fake | none; unknown means none). */
export function selectOcr(
  opts: Pick<BuildAppOptions, 'ocr' | 'dataDir'>,
  env: Env,
  warn: (message: string) => void,
): OcrPort {
  if (opts.ocr === null) return new NoneOcrAdapter();
  if (opts.ocr) return opts.ocr;
  const name = env.OCR_ADAPTER?.trim().toLowerCase();
  if (!name || name === 'tesseract') return new TesseractOcrAdapter({ cacheDir: path.join(opts.dataDir, 'ocr-cache') });
  if (name === 'fake') return new FakeOcrAdapter();
  if (name !== 'none') warn(`Unknown OCR_ADAPTER "${name.slice(0, 40)}": OCR is disabled (use tesseract, fake or none)`);
  return new NoneOcrAdapter();
}

/** VERSION_IDLE_MS when it is a positive number of ms; otherwise 60 s. */
export function versionIdleFromEnv(env: Env): number {
  const raw = Number(env.VERSION_IDLE_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_IDLE_MS;
}

export interface AiTuning {
  running?: number;
  queued?: number;
  maxWaitMs?: number;
  timeouts?: Partial<AiTimeouts>;
  refreshMinIntervalMs?: number;
  /** Longest wait for an adapter to close after a run (default 5 s). */
  closeWaitMs?: number;
  /** Model override; default AI_MODEL, else each feature's own. */
  model?: string;
}

/** JSON bodies carry markdown (up to 5M chars, up to 4 bytes each in UTF-8, plus escapes). */
const JSON_BODY_LIMIT = 32 * 1024 * 1024;

function envConcurrency(): number | undefined {
  const raw = Number(process.env.EXPORT_CONCURRENCY);
  return Number.isInteger(raw) && raw >= 1 ? raw : undefined;
}

type Env = Record<string, string | undefined>;

/** AI_MAX_CONCURRENT clamped to 1..4; 2 when unset or not a number. */
export function aiConcurrencyFromEnv(env: Env): number {
  const raw = Number(env.AI_MAX_CONCURRENT);
  return Number.isFinite(raw) && raw >= 1 ? Math.min(4, Math.floor(raw)) : 2;
}

const MODEL_ALIAS = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,63}$/;

/** AI_MODEL when it is a plain model name; otherwise undefined (each feature keeps its own model). */
export function aiModelFromEnv(env: Env, warn: (message: string) => void = () => undefined): string | undefined {
  const raw = env.AI_MODEL?.trim();
  if (!raw) return undefined;
  if (MODEL_ALIAS.test(raw)) return raw;
  warn('Ignoring AI_MODEL: not a plain model name');
  return undefined;
}

/**
 * Pick the AI provider. An injected port wins, `null` disables. Otherwise AI_ADAPTER decides
 * (claude | fake | none; unknown means none). Under tests (NODE_ENV=test or VITEST) the real Claude
 * adapter can never come from the environment: a stray AI_ADAPTER=claude in the developer's shell
 * must not make a test run spawn the CLI. Only an injected port can bring one in there.
 */
export function selectAi(opts: Pick<BuildAppOptions, 'ai'>, env: Env, warn: (message: string) => void): AiPort {
  if (opts.ai === null) return new NoneAiAdapter();
  if (opts.ai) return opts.ai;
  const underTest = env.NODE_ENV === 'test' || Boolean(env.VITEST);
  const name = env.AI_ADAPTER?.trim().toLowerCase();
  if (!name) return underTest ? new NoneAiAdapter() : new ClaudeCliAdapter();
  if (name === 'claude') {
    if (!underTest) return new ClaudeCliAdapter();
    warn('Ignoring AI_ADAPTER=claude under tests: the real Claude CLI is never used here');
    return new NoneAiAdapter();
  }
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
    versions: new SqliteVersionStore(db),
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
  const autoVersions = new AutoVersions(
    opts.timers ?? systemTimers,
    (docId) => {
      if (base.docs.exists(docId)) recordCurrent(base, docId, { kind: 'auto', label: 'idle' });
    },
    opts.versionIdleMs ?? versionIdleFromEnv(process.env),
    (message) => app.log.warn(message),
  );
  base.changes = autoVersions;
  const ocr = selectOcr(opts, process.env, (message) => app.log.warn(message));
  const deps: AppDeps = {
    ...base, queue, events, exportFiles, lag, rendererVersion: renderer.version ?? 'unknown',
  };

  app.addHook('onClose', async () => {
    // Stop taking jobs, close the browser (rejects attempts in flight), wait for them, then the db.
    const settled = queue.stop();
    try {
      autoVersions.flushAndStop(); // waiting idle versions are taken now, while the db is open
      await renderer.close?.();
      await settled;
    } finally {
      lag.stop();
      await ocr.close().catch(() => undefined);
      jobsDb.close();
      db.close();
    }
  });
  base.docs.seedFrom(opts.seedDir);
  for (const dir of opts.extraSeedDirs ?? []) base.docs.seedFrom(dir);
  reconcileDocs(base, (msg) => app.log.warn(msg));

  healthRoutes(app, deps);
  docsRoutes(app, deps);
  imageRoutes(app, deps);
  editRoutes(app, deps);
  versionRoutes(app, deps);
  redactionRoutes(app, new RedactionService(base, ocr));
  exportRoutes(app, deps);
  eventRoutes(app, deps);

  // Inline AI: constructing an adapter never spawns anything, and nothing here waits on it at boot.
  const tuning = opts.aiTuning ?? {};
  const warn = (message: string): void => app.log.warn(message);
  const aiPort = selectAi(opts, process.env, warn);
  aiRoutes(app, {
    port: aiPort,
    status: new AiStatusService(aiPort, base.clock, tuning.refreshMinIntervalMs),
    limiter: new AiLimiter({
      running: tuning.running ?? aiConcurrencyFromEnv(process.env),
      queued: tuning.queued,
      maxWaitMs: tuning.maxWaitMs,
    }),
    ids: base.ids,
    clock: base.clock,
    model: tuning.model ?? aiModelFromEnv(process.env, warn),
    timeouts: tuning.timeouts,
    closeWaitMs: tuning.closeWaitMs,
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

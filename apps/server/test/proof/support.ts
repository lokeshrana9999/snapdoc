/**
 * Shared helpers of the proof suites (determinism, load, chaos): a real server child process,
 * JSON helpers over fetch, polling, process checks. Not a test file itself.
 */
import { fork, spawnSync, type ChildProcess } from 'node:child_process';
import { createWriteStream, mkdirSync, type WriteStream } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ExportAccepted, ExportJob, Health } from '@snapdoc/contracts';

export const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SERVER_ENTRY = path.join(REPO_ROOT, 'apps', 'server', 'src', 'index.ts');

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

/** Poll until `check` returns a value other than undefined; throw on timeout. */
export async function waitFor<T>(
  what: string, check: () => T | undefined | Promise<T | undefined>, timeoutMs: number, intervalMs = 100,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out after ${timeoutMs} ms waiting for ${what}`);
    await sleep(intervalMs);
  }
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Hard-kill a process and everything it started (Windows: taskkill /T /F; elsewhere: SIGKILL). */
export function killTree(pid: number): void {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
  }
}

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!;
}

export interface HttpResult<T> { status: number; body: T; raw: Buffer; ms: number }

export class Api {
  constructor(readonly base: string) {}

  async request<T = unknown>(
    method: string, url: string, init: { json?: unknown; headers?: Record<string, string> } = {},
  ): Promise<HttpResult<T>> {
    const started = performance.now();
    const res = await fetch(this.base + url, {
      method,
      headers: { ...(init.json === undefined ? {} : { 'content-type': 'application/json' }), ...init.headers },
      body: init.json === undefined ? undefined : JSON.stringify(init.json),
    });
    const raw = Buffer.from(await res.arrayBuffer());
    const ms = performance.now() - started;
    const type = res.headers.get('content-type') ?? '';
    const body = (type.includes('json') && raw.length > 0 ? JSON.parse(raw.toString('utf8')) : undefined) as T;
    return { status: res.status, body, raw, ms };
  }

  get<T = unknown>(url: string): Promise<HttpResult<T>> { return this.request<T>('GET', url); }

  health(): Promise<HttpResult<Health>> { return this.get<Health>('/api/health'); }

  async startExport(docId: string, force = true): Promise<ExportJob> {
    const res = await this.request<ExportAccepted>('POST', '/api/exports', { json: { docId, force } });
    if (res.status !== 202) throw new Error(`POST /api/exports ${docId} -> ${res.status} ${res.raw.toString('utf8')}`);
    return res.body.job;
  }

  async job(jobId: string): Promise<ExportJob> {
    const res = await this.get<ExportJob>(`/api/exports/${jobId}`);
    if (res.status !== 200) throw new Error(`GET job ${jobId} -> ${res.status}`);
    return res.body;
  }

  /** Poll a job until it is done or failed. */
  async finish(jobId: string, timeoutMs: number): Promise<ExportJob> {
    return waitFor(`job ${jobId} to finish`, async () => {
      const job = await this.job(jobId);
      return job.state === 'done' || job.state === 'failed' ? job : undefined;
    }, timeoutMs, 150);
  }

  async pdf(jobId: string): Promise<Buffer> {
    const res = await this.get(`/api/exports/${jobId}/pdf`);
    if (res.status !== 200) throw new Error(`GET pdf ${jobId} -> ${res.status}`);
    return res.raw;
  }
}

export interface ServerProcess {
  child: ChildProcess;
  pid: number;
  base: string;
  api: Api;
  logFile: string;
  /** Resolves with the exit code once the process is gone. */
  exited: Promise<number | null>;
  /** Graceful stop over the IPC channel: the server runs app.close() (Chromium included) and exits. */
  stop(timeoutMs?: number): Promise<number | null>;
  /** taskkill /T /F: no handlers run. */
  kill(): Promise<void>;
}

/**
 * Start the real server (`src/index.ts` under tsx) as a child with an IPC channel, so the process
 * under test owns its own event loop and `child.send('shutdown')` stops it gracefully on Windows too.
 */
export async function startServer(dataDir: string, env: Record<string, string> = {}): Promise<ServerProcess> {
  const port = await freePort();
  const logDir = path.join(tmpdir(), 'snapdoc-proof-logs');
  mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, `server-${Date.now()}-${port}.log`);
  const log: WriteStream = createWriteStream(logFile);
  const child = fork(SERVER_ENTRY, [], {
    cwd: REPO_ROOT,
    // SNAPDOC_PROOF_PROFILE_DIR=<dir> writes a CPU profile of the server (for lag investigations).
    execArgv: ['--import', 'tsx', ...(process.env.SNAPDOC_PROOF_PROFILE_DIR
      ? ['--cpu-prof', `--cpu-prof-dir=${process.env.SNAPDOC_PROOF_PROFILE_DIR}`] : [])],
    silent: true,
    env: { ...process.env, AI_ADAPTER: 'none', DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'production', ...env },
  });
  child.stdout?.pipe(log, { end: false });
  child.stderr?.pipe(log, { end: false });
  const exited = new Promise<number | null>((resolve) => {
    child.once('exit', (code) => {
      log.end();
      resolve(code);
    });
  });
  const pid = child.pid;
  if (pid === undefined) throw new Error('Server child did not start');
  const base = `http://127.0.0.1:${port}`;
  const api = new Api(base);
  const server: ServerProcess = {
    child, pid, base, api, logFile, exited,
    async stop(timeoutMs = 30_000) {
      if (child.exitCode !== null || child.signalCode !== null) return exited;
      if (child.connected) child.send('shutdown');
      const code = await Promise.race([exited, sleep(timeoutMs).then(() => 'timeout' as const)]);
      if (code === 'timeout') {
        killTree(pid);
        throw new Error(`Server ${pid} did not stop within ${timeoutMs} ms (see ${logFile})`);
      }
      return code;
    },
    async kill() {
      killTree(pid);
      await Promise.race([exited, sleep(10_000)]);
    },
  };
  try {
    await waitFor('server health', async () => {
      if (child.exitCode !== null) throw new Error(`Server exited early with ${child.exitCode} (see ${logFile})`);
      try {
        return (await api.health()).status === 200 ? true : undefined;
      } catch {
        return undefined;
      }
    }, 60_000, 200);
  } catch (error) {
    killTree(pid);
    throw error;
  }
  return server;
}

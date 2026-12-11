import { spawn, type ChildProcess } from 'node:child_process';

/**
 * Generic bounded child-process runner (no knowledge of any CLI). Used by the AI adapters, which
 * must be able to start an agent, read a bounded NDJSON stream, and kill the whole process tree.
 *
 * Rules: `shell: false` always, stdout is split into lines with byte limits, stderr is drained and
 * only counted, stdin is written once and closed, and `kill()` terminates descendants too
 * (taskkill /T on Windows, a process group on POSIX). Every live child is in a registry so a
 * server shutdown can `killAll()`.
 */

/** Stdout broke a configured limit; the stream ends with this error and the child is killed. */
export class ProcessOutputError extends Error {
  constructor(readonly reason: 'line_too_long' | 'total_too_long', message?: string) {
    super(message ?? reason);
    this.name = 'ProcessOutputError';
  }
}

export interface SpawnBoundedOptions {
  file: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** Written to stdin as UTF-8, then stdin is ended. Without it stdin is just ended. */
  stdin?: string;
  /** Longest stdout line, in bytes, newline excluded. */
  maxLineBytes: number;
  /** Longest total stdout, in bytes. */
  maxTotalBytes: number;
}

export interface ProcessExit {
  code: number | null;
  signal: string | null;
}

export interface RunningProcess {
  readonly pid: number | undefined;
  /**
   * Stdout lines (no `\n`, a trailing `\r` is removed). Single use. Ends at EOF, after `kill()`
   * (lines still buffered at that moment are dropped), or by throwing ProcessOutputError.
   */
  readonly lines: AsyncIterable<string>;
  /** Resolves when the process exited (or immediately if it never started). Never rejects. */
  readonly exit: Promise<ProcessExit>;
  /** Resolves null once the process started, or with the spawn error (eg ENOENT). Never rejects. */
  readonly spawnError: Promise<Error | null>;
  /** Stderr bytes seen so far (content is never kept). */
  stderrBytes(): number;
  /**
   * Kill the process tree. Idempotent (same promise every call). Resolves once the process is gone
   * or the bounded wait is exhausted: true when the process is confirmed exited, false if it is
   * still alive (the caller must then fail closed and not reuse its working directory).
   */
  kill(): Promise<boolean>;
}

const KILL_WAIT_MS = 5_000;
const POSIX_GRACE_MS = 2_000;
/** Grace for a child that is exiting by itself before we start the (slow) tree kill. */
const EXIT_PROBE_MS = 60;
/** After the process exited, how long a grandchild may keep the stdout pipe open before we cut it. */
const PIPE_LINGER_MS = 1_000;
/** Pause reading stdout while this many lines wait for the consumer. */
const QUEUE_HIGH_WATER = 64;

const live = new Set<RunningProcess>();

/** Number of children currently registered (for tests and diagnostics). */
export function liveProcessCount(): number {
  return live.size;
}

/** Kill every live child started by spawnBounded. Used on disposal. */
export async function killAll(): Promise<boolean> {
  const results = await Promise.all([...live].map((proc) => proc.kill()));
  return results.every(Boolean);
}

export function spawnBounded(opts: SpawnBoundedOptions): RunningProcess {
  const child = spawn(opts.file, opts.args, {
    shell: false,
    windowsHide: true,
    cwd: opts.cwd,
    env: opts.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  return wrap(child, opts);
}

type QueueItem = { line: string } | { error: Error } | { end: true };

function wrap(child: ChildProcess, opts: SpawnBoundedOptions): RunningProcess {
  let exited = false;
  let killed = false;
  let stderrBytes = 0;
  /** True while we (not the child or the OS) are holding stdout paused because the consumer is slow. */
  let backpressured = false;
  let killPromise: Promise<boolean> | undefined;

  let resolveExit!: (exit: ProcessExit) => void;
  const exit = new Promise<ProcessExit>((resolve) => (resolveExit = resolve));
  let resolveSpawn!: (error: Error | null) => void;
  const spawnError = new Promise<Error | null>((resolve) => (resolveSpawn = resolve));

  // --- output queue -------------------------------------------------------------------------
  const queue: QueueItem[] = [];
  let wake: (() => void) | undefined;
  let finished = false;
  const push = (item: QueueItem) => {
    if (finished) return;
    if ('error' in item || 'end' in item) finished = true;
    queue.push(item);
    wake?.();
  };
  const stdout = child.stdout!;
  const settle = (item: QueueItem) => {
    push(item);
    stdout.pause();
  };

  // --- stdout splitting ---------------------------------------------------------------------
  // Lines are split on the byte 0x0A, which never occurs inside a multibyte UTF-8 sequence, so
  // decoding each complete line as a unit is equivalent to a streaming decoder: a character split
  // across chunks is rejoined before it is decoded.
  let pending: Buffer[] = [];
  let pendingBytes = 0;
  let totalBytes = 0;
  const emitLine = () => {
    let line = Buffer.concat(pending, pendingBytes).toString('utf8');
    pending = [];
    pendingBytes = 0;
    if (line.endsWith('\r')) line = line.slice(0, -1);
    push({ line });
  };
  const onData = (chunk: Buffer) => {
    if (finished || killed) return;
    totalBytes += chunk.length;
    if (totalBytes > opts.maxTotalBytes) {
      settle({ error: new ProcessOutputError('total_too_long', `stdout over ${opts.maxTotalBytes} bytes`) });
      void api.kill();
      return;
    }
    let start = 0;
    for (;;) {
      const nl = chunk.indexOf(0x0a, start);
      const end = nl === -1 ? chunk.length : nl;
      const segment = end - start;
      if (pendingBytes + segment > opts.maxLineBytes) {
        settle({ error: new ProcessOutputError('line_too_long', `stdout line over ${opts.maxLineBytes} bytes`) });
        void api.kill();
        return;
      }
      if (segment > 0) {
        pending.push(chunk.subarray(start, end));
        pendingBytes += segment;
      }
      if (nl === -1) break;
      emitLine();
      start = nl + 1;
    }
    if (queue.length >= QUEUE_HIGH_WATER) {
      backpressured = true;
      stdout.pause();
    }
  };
  stdout.on('data', onData);
  stdout.on('error', () => undefined);
  stdout.on('end', () => {
    if (!finished && !killed && pendingBytes > 0) emitLine();
    push({ end: true });
  });
  stdout.on('close', () => push({ end: true }));

  // --- stderr, stdin ------------------------------------------------------------------------
  child.stderr!.on('data', (chunk: Buffer) => {
    stderrBytes += chunk.length;
  });
  child.stderr!.on('error', () => undefined);
  const stdin = child.stdin!;
  stdin.on('error', () => undefined); // EPIPE when the child exits before reading
  if (opts.stdin !== undefined) stdin.end(Buffer.from(opts.stdin, 'utf8'));
  else stdin.end();

  // --- lifecycle ----------------------------------------------------------------------------
  child.on('spawn', () => resolveSpawn(null));
  child.on('error', (error) => {
    resolveSpawn(error);
    if (child.pid === undefined && !exited) {
      // Failed to start: there is no 'exit' event.
      exited = true;
      resolveExit({ code: null, signal: null });
      live.delete(api);
      push({ end: true });
    }
  });
  child.on('exit', (code, signal) => {
    exited = true;
    live.delete(api);
    resolveExit({ code, signal });
    // A grandchild can keep the pipes open after the child is gone; do not wait for it forever.
    // But never cut the pipe while unread output sits in it because our own consumer is slow.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      timer = setTimeout(() => {
        if (backpressured && !killed) return arm();
        stdout.destroy();
        child.stderr!.destroy();
      }, PIPE_LINGER_MS);
      timer.unref();
    };
    arm();
    child.once('close', () => clearTimeout(timer));
  });

  async function* lines(): AsyncGenerator<string> {
    for (;;) {
      const item = queue.shift();
      if (item === undefined) {
        if (killed) return;
        await new Promise<void>((resolve) => {
          wake = resolve;
          if (queue.length > 0 || killed) resolve();
        });
        wake = undefined;
        continue;
      }
      if (queue.length < QUEUE_HIGH_WATER / 2 && !finished && !killed) {
        backpressured = false;
        stdout.resume();
      }
      if ('line' in item) {
        yield item.line;
        continue;
      }
      if ('error' in item) throw item.error;
      return;
    }
  }

  const api: RunningProcess = {
    pid: child.pid,
    lines: lines(),
    exit,
    spawnError,
    stderrBytes: () => stderrBytes,
    kill() {
      killPromise ??= terminate();
      return killPromise;
    },
  };

  async function terminate(): Promise<boolean> {
    // Stop delivering output right away: a killed CLI can still flush ~100 buffered lines.
    killed = true;
    backpressured = false;
    // Keep a pending output error (it is why we are killing); drop everything else.
    const errors = queue.filter((item) => 'error' in item);
    queue.length = 0;
    queue.push(...errors);
    finished = true;
    wake?.();
    stdout.pause();
    stdout.removeListener('data', onData);
    stdout.resume(); // keep draining so the child cannot block on a full pipe
    // A child that is already finishing on its own (it just wrote its last line) usually exits
    // within a few ms; spawning taskkill for it costs 0.4 s on Windows. Output is already cut off.
    await Promise.race([exit, delay(EXIT_PROBE_MS)]);
    try {
      if (process.platform === 'win32') await killWindows(child, () => exited);
      else await killPosix(child, () => exited);
    } catch {
      // Termination is best effort; the bounded waits below still apply.
    }
    await Promise.race([exit, delay(KILL_WAIT_MS)]);
    return exited;
  }

  if (child.pid !== undefined) live.add(api);
  return api;
}

const delay = (ms: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref();
  });

async function killWindows(child: ChildProcess, hasExited: () => boolean): Promise<void> {
  const pid = child.pid;
  if (hasExited()) return;
  if (pid !== undefined && Number.isInteger(pid) && pid > 0) {
    const taskkill = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\taskkill.exe`;
    await new Promise<void>((resolve) => {
      const killer = spawn(taskkill, ['/PID', String(pid), '/T', '/F'], {
        shell: false,
        windowsHide: true,
        stdio: 'ignore',
      });
      const timer = setTimeout(resolve, KILL_WAIT_MS);
      timer.unref();
      killer.once('error', () => {
        clearTimeout(timer);
        resolve();
      });
      killer.once('close', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
  if (!hasExited()) {
    // taskkill failed or was unavailable: at least stop the direct child.
    try {
      child.kill();
    } catch {
      // already gone
    }
  }
}

async function killPosix(child: ChildProcess, hasExited: () => boolean): Promise<void> {
  const pid = child.pid;
  if (pid === undefined || !Number.isInteger(pid) || pid <= 0) return;
  const signalGroup = (signal: NodeJS.Signals): boolean => {
    try {
      process.kill(-pid, signal); // the child leads its own group (detached)
      return true;
    } catch {
      return false;
    }
  };
  // The group can outlive its leader, so signal it even when the leader already exited.
  const groupAlive = signalGroup('SIGTERM');
  if (!groupAlive && !hasExited()) {
    try {
      child.kill('SIGTERM');
    } catch {
      // already gone
    }
  }
  const deadline = Date.now() + POSIX_GRACE_MS;
  while (Date.now() < deadline) {
    if (hasExited() && !isGroupAlive(pid)) return;
    await delay(50);
  }
  signalGroup('SIGKILL');
  if (!hasExited()) {
    try {
      child.kill('SIGKILL');
    } catch {
      // already gone
    }
  }
}

function isGroupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

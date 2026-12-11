import { accessSync, constants, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AI_MAX_OUTPUT_CHARS, type AiStatus } from '@snapdoc/contracts';
import { AiError, type AiChunk, type AiPort, type AiRequest } from '../ports.js';
import { ProcessOutputError, killAll, spawnBounded, type RunningProcess } from './process-runner.js';

/**
 * AiPort adapter for the user's signed-in Claude CLI (`claude -p`, stream-json).
 *
 * One process per request. The static system prompt goes in argv, every character of user text
 * goes in as one JSON line on stdin. The run only counts if the CLI's own `init` event proves the
 * isolation we asked for (no tools, no API key), so a stray key cannot move the user to API billing.
 * Event shapes: plans/ai-inline/cli-probes.md (P2, P4, P6, P8).
 */

export interface ClaudeCliOptions {
  /** Explicit executable (skips resolution). */
  bin?: string;
  /** Test seam: run `file prefixArgs... <claude argv>` instead of a resolved binary. */
  command?: { file: string; prefixArgs: string[] };
  /** Environment the provider environment is derived from. Default process.env. */
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** Timeout for each of `--version` and `auth status`. Default 10 s. */
  probeTimeoutMs?: number;
  /** Clock for the status cache only. Default Date.now. */
  now?: () => number;
  /** Folder under which per-run scratch directories are made. Default os.tmpdir(). */
  scratchRoot?: string;
}

const PROVIDER = 'claude-cli' as const;
const LABEL = 'Claude CLI';
const MAX_LINE_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const PROBE_MAX_LINE_BYTES = 64 * 1024;
const PROBE_MAX_TOTAL_BYTES = 256 * 1024;
const DEFAULT_PROBE_TIMEOUT_MS = 10_000;
const LONG_TTL_MS = 5 * 60_000;
const SHORT_TTL_MS = 60_000;
/** After a good `result` line, how long the process may take to close stdout and exit. */
const POST_RESULT_GRACE_MS = 5_000;

// ---------------------------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------------------------

/** Exactly the production argv (plan: "Claude CLI argv"). `--system-prompt` is last. */
export function claudeArgv(req: AiRequest): string[] {
  return [
    '-p',
    '--safe-mode',
    '--strict-mcp-config',
    '--setting-sources', '',
    '--tools', '',
    '--no-session-persistence',
    '--model', req.model,
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--system-prompt', req.system,
  ];
}

/** The one stdin line: a stream-json user message. */
export function claudeStdin(user: string): string {
  const input = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: user }] } };
  return `${JSON.stringify(input)}\n`;
}

const FORBIDDEN_EXT = new Set(['.cmd', '.bat', '.ps1']);
const hasForbiddenExt = (file: string) => FORBIDDEN_EXT.has(path.win32.extname(file).toLowerCase());

function defaultExists(platform: NodeJS.Platform): (file: string) => boolean {
  return (file) => {
    try {
      if (!statSync(file).isFile()) return false;
      if (platform !== 'win32') accessSync(file, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };
}

function envGet(env: NodeJS.ProcessEnv, name: string, platform: NodeJS.Platform): string | undefined {
  if (platform !== 'win32') return env[name];
  const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : env[key];
}

/**
 * Find the native Claude executable without a shell. Order: absolute CLAUDE_BIN; `claude.exe`
 * (Windows) or `claude` (POSIX) on PATH; on Windows the npm wrapper's sibling
 * `node_modules\@anthropic-ai\claude-code\bin\claude.exe` next to a `claude.cmd` on PATH.
 * Never returns a .cmd, .bat or .ps1 file.
 */
export function resolveClaudeBin(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  exists: (file: string) => boolean = defaultExists(platform),
): string | undefined {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const fromEnv = envGet(env, 'CLAUDE_BIN', platform)?.trim();
  if (fromEnv && p.isAbsolute(fromEnv) && !hasForbiddenExt(fromEnv) && exists(fromEnv)) return fromEnv;

  const rawPath = envGet(env, 'PATH', platform) ?? '';
  const dirs = rawPath
    .split(p.delimiter)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1'))
    .filter((dir) => dir.length > 0 && p.isAbsolute(dir));

  const name = platform === 'win32' ? 'claude.exe' : 'claude';
  for (const dir of dirs) {
    const candidate = p.join(dir, name);
    if (exists(candidate)) return candidate;
  }
  if (platform === 'win32') {
    for (const dir of dirs) {
      if (!exists(p.join(dir, 'claude.cmd'))) continue;
      const sibling = p.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
      if (exists(sibling)) return sibling;
    }
  }
  return undefined;
}

const STRIPPED_ENV = new Set([
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_MODEL',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'AWS_BEARER_TOKEN_BEDROCK',
  'NODE_OPTIONS',
]);

/**
 * The environment the CLI runs with: a copy of `env` without API keys, auth overrides, alternative
 * providers (Bedrock, Vertex, Foundry) and NODE_OPTIONS. Everything else (PATH, HOME/USERPROFILE,
 * APPDATA, LOCALAPPDATA, SystemRoot, TEMP, CLAUDE_CONFIG_DIR ...) is kept so the sign-in is found.
 */
export function providerEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (STRIPPED_ENV.has(upper) || upper.startsWith('ANTHROPIC_') || upper.startsWith('CLAUDE_CODE_USE_')) continue;
    out[key] = value;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Stream parser (pure; one instance per run)
// ---------------------------------------------------------------------------------------------

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const TOOL_BLOCKS = new Set(['tool_use', 'server_tool_use', 'mcp_tool_use']);

/**
 * Turns the CLI's NDJSON lines into `text` chunks and, at the end, one `result`.
 * `push(line)` returns the text deltas of that line and throws AiError on anything unsafe; `end()`
 * returns the result chunk (or throws). The result is held back until `end()` so that a second
 * `result` line, or a failing exit, can still reject the run.
 */
export class ClaudeStreamParser {
  private initOk = false;
  private textChars = 0;
  private result: { text: string; durationMs: number | undefined } | undefined;

  constructor(private readonly model: string) {}

  get hasResult(): boolean {
    return this.result !== undefined;
  }

  push(line: string): AiChunk[] {
    if (line.trim() === '') return [];
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      throw new AiError('bad_output', 'malformed JSON line');
    }
    if (!isObject(event) || typeof event.type !== 'string') throw new AiError('bad_output', 'unexpected line');

    switch (event.type) {
      case 'system':
        if (event.subtype === 'init') this.checkInit(event);
        return [];
      case 'stream_event':
        return this.streamEvent(event);
      case 'assistant':
        this.checkAssistant(event);
        return [];
      case 'result':
        this.resultLine(event);
        return [];
      case 'tool_use':
      case 'tool_result':
        throw new AiError('bad_output', 'tool use in output');
      default:
        return []; // rate_limit_event and anything unknown
    }
  }

  /** Call after stdout closed and the process exited cleanly. */
  end(elapsedMs: number): AiChunk {
    if (!this.result) throw new AiError('agent_failed', 'no result');
    return {
      type: 'result',
      text: this.result.text,
      durationMs: this.result.durationMs ?? elapsedMs,
      model: this.model,
    };
  }

  private checkInit(event: Json): void {
    const toolsEmpty = Array.isArray(event.tools) && event.tools.length === 0;
    if (!toolsEmpty || event.apiKeySource !== 'none') throw new AiError('isolation_failed', 'init isolation check failed');
    this.initOk = true;
  }

  private streamEvent(event: Json): AiChunk[] {
    const inner = event.event;
    if (!isObject(inner)) return [];
    if (inner.type === 'content_block_start') {
      const block = inner.content_block;
      if (isObject(block) && typeof block.type === 'string' && TOOL_BLOCKS.has(block.type)) {
        throw new AiError('bad_output', 'tool use in output');
      }
      return [];
    }
    if (inner.type !== 'content_block_delta') return [];
    const delta = inner.delta;
    if (!isObject(delta) || delta.type !== 'text_delta' || typeof delta.text !== 'string') return [];
    if (!this.initOk) throw new AiError('isolation_failed', 'text before verified init');
    if (this.result) throw new AiError('bad_output', 'text after result');
    this.textChars += delta.text.length;
    if (this.textChars > AI_MAX_OUTPUT_CHARS) throw new AiError('bad_output', 'answer too long');
    return delta.text === '' ? [] : [{ type: 'text', delta: delta.text }];
  }

  private checkAssistant(event: Json): void {
    const message = event.message;
    const content = isObject(message) ? message.content : undefined;
    if (!Array.isArray(content)) return;
    for (const block of content) {
      if (isObject(block) && typeof block.type === 'string' && TOOL_BLOCKS.has(block.type)) {
        throw new AiError('bad_output', 'tool use in output');
      }
    }
  }

  private resultLine(event: Json): void {
    if (this.result) throw new AiError('bad_output', 'second result');
    if (event.is_error === true) throw mapResultError(event);
    if (event.is_error !== false || typeof event.result !== 'string') throw new AiError('bad_output', 'unusable result');
    if (!this.initOk) throw new AiError('isolation_failed', 'result before verified init');
    if (event.result.trim() === '' || event.result.length > AI_MAX_OUTPUT_CHARS) throw new AiError('bad_output', 'unusable answer');
    const duration = event.duration_ms;
    this.result = {
      text: event.result,
      durationMs: typeof duration === 'number' && Number.isFinite(duration) && duration >= 0 ? duration : undefined,
    };
  }
}

/** `is_error: true` result lines. Never looks at `subtype` (signed-out runs report "success"). */
function mapResultError(event: Json): AiError {
  const apiError = typeof event.api_error === 'string' ? event.api_error : '';
  const text = typeof event.result === 'string' ? event.result : '';
  if (apiError === 'no_credential' || /not logged in|please run \/login/i.test(text)) return new AiError('not_logged_in');
  if (/rate[_ -]?limit/i.test(apiError) || /rate[_ -]?limit/i.test(text)) return new AiError('rate_limited');
  return new AiError('agent_failed', 'agent reported an error');
}

/** Run a whole recording through the parser (tests, fixtures). Throws AiError like a real run. */
export function parseClaudeStream(lines: Iterable<string>, model: string, elapsedMs = 0): AiChunk[] {
  const parser = new ClaudeStreamParser(model);
  const out: AiChunk[] = [];
  for (const line of lines) out.push(...parser.push(line));
  out.push(parser.end(elapsedMs));
  return out;
}

// ---------------------------------------------------------------------------------------------
// Adapter
// ---------------------------------------------------------------------------------------------

type ProbeOutcome = { kind: 'ok'; stdout: string } | { kind: 'missing' } | { kind: 'failed' };

const status = (reason: AiStatus['reason'], extra: Partial<AiStatus> = {}): AiStatus => ({
  available: reason === 'ready',
  reason,
  provider: PROVIDER,
  label: LABEL,
  ...extra,
});

/** Await `promise`, but reject with timeout after `ms` or canceled when `signal` aborts. */
function guarded<T>(promise: Promise<T>, ms: number, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => finish(() => reject(new AiError('timeout'))), Math.max(1, ms));
    const onAbort = () => finish(() => reject(new AiError('canceled')));
    const finish = (fn: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      fn();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error)),
    );
  });
}

export class ClaudeCliAdapter implements AiPort {
  readonly provider = PROVIDER;
  private readonly env: NodeJS.ProcessEnv;
  private readonly platform: NodeJS.Platform;
  private readonly probeTimeoutMs: number;
  private readonly now: () => number;
  private cache: { status: AiStatus; expiresAt: number } | undefined;
  private pending: Promise<AiStatus> | undefined;
  private disposed = false;

  /** Does not spawn anything. */
  constructor(private readonly options: ClaudeCliOptions = {}) {
    this.env = options.env ?? process.env;
    this.platform = options.platform ?? process.platform;
    this.probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
    this.now = options.now ?? Date.now;
  }

  // --- status ---------------------------------------------------------------------------------

  async status(opts: { force?: boolean } = {}): Promise<AiStatus> {
    if (this.disposed) return status('probe_failed');
    if (!opts.force && this.cache && this.now() < this.cache.expiresAt) return this.cache.status;
    if (this.pending) return this.pending;
    const probe = this.probe()
      .catch(() => status('probe_failed'))
      .then((result) => {
        const ttl = result.reason === 'ready' || result.reason === 'not_installed' ? LONG_TTL_MS : SHORT_TTL_MS;
        this.cache = { status: result, expiresAt: this.now() + ttl };
        return result;
      })
      .finally(() => {
        if (this.pending === probe) this.pending = undefined;
      });
    this.pending = probe;
    return probe;
  }

  private async probe(): Promise<AiStatus> {
    const command = this.command();
    if (!command) return status('not_installed');
    const env = providerEnv(this.env);
    const [version, auth] = await Promise.all([
      this.runProbe(command, ['--version'], env),
      this.runProbe(command, ['auth', 'status'], env),
    ]);
    if (version.kind === 'missing' || auth.kind === 'missing') return status('not_installed');
    if (version.kind === 'failed' || auth.kind === 'failed') return status('probe_failed');

    let loggedIn: unknown;
    try {
      const parsed: unknown = JSON.parse(auth.stdout);
      loggedIn = isObject(parsed) ? parsed.loggedIn : undefined;
    } catch {
      return status('probe_failed');
    }
    if (loggedIn === false) return status('not_logged_in');
    if (loggedIn !== true) return status('probe_failed');
    const semver = /\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/.exec(version.stdout)?.[0];
    if (!semver) return status('probe_failed');
    return status('ready', { version: semver });
  }

  /** One short-lived probe process in its own empty scratch directory. */
  private async runProbe(
    command: { file: string; prefixArgs: string[] },
    args: string[],
    env: NodeJS.ProcessEnv,
  ): Promise<ProbeOutcome> {
    let scratch: string | undefined;
    let proc: RunningProcess | undefined;
    try {
      scratch = await this.makeScratch();
      proc = spawnBounded({
        file: command.file,
        args: [...command.prefixArgs, ...args],
        cwd: scratch,
        env,
        maxLineBytes: PROBE_MAX_LINE_BYTES,
        maxTotalBytes: PROBE_MAX_TOTAL_BYTES,
      });
      const running = proc;
      const collect = async () => {
        const lines: string[] = [];
        for await (const line of running.lines) lines.push(line);
        const spawnError = await running.spawnError;
        if (spawnError) return spawnError;
        await running.exit;
        return lines.join('\n');
      };
      const result = await guarded(collect(), this.probeTimeoutMs, new AbortController().signal);
      if (result instanceof Error) {
        const code = (result as NodeJS.ErrnoException).code;
        return code === 'ENOENT' || code === 'EACCES' ? { kind: 'missing' } : { kind: 'failed' };
      }
      return { kind: 'ok', stdout: result };
    } catch {
      return { kind: 'failed' };
    } finally {
      await proc?.kill();
      if (scratch) await removeDir(scratch);
    }
  }

  // --- stream ---------------------------------------------------------------------------------

  async *stream(req: AiRequest, signal: AbortSignal): AsyncGenerator<AiChunk> {
    if (this.disposed) throw new AiError('agent_failed', 'adapter disposed');
    if (signal.aborted) throw new AiError('canceled');
    const command = this.command();
    if (!command) throw new AiError('not_installed');

    let scratch: string | undefined;
    let proc: RunningProcess | undefined;
    try {
      scratch = await this.makeScratch();
      if (signal.aborted) throw new AiError('canceled');
      proc = spawnBounded({
        file: command.file,
        args: [...command.prefixArgs, ...claudeArgv(req)],
        cwd: scratch,
        env: providerEnv(this.env),
        stdin: claudeStdin(req.user),
        maxLineBytes: MAX_LINE_BYTES,
        maxTotalBytes: MAX_TOTAL_BYTES,
      });
      yield* this.consume(proc, req, signal);
    } catch (error) {
      if (error instanceof AiError && error.code === 'not_logged_in') this.cache = undefined;
      throw error;
    } finally {
      // Stop first, then clean up: the child must be gone before its working directory is removed.
      await proc?.kill();
      if (scratch) await removeDir(scratch);
    }
  }

  private async *consume(proc: RunningProcess, req: AiRequest, signal: AbortSignal): AsyncGenerator<AiChunk> {
    const { firstByteMs, idleMs, totalMs } = req.timeouts;
    const parser = new ClaudeStreamParser(req.model);
    const iterator = proc.lines[Symbol.asyncIterator]();
    const startedAt = Date.now();
    const remaining = () => totalMs - (Date.now() - startedAt);
    const wait = <T>(promise: Promise<T>, phaseMs: number) => guarded(promise, Math.min(phaseMs, remaining()), signal);

    let first = true;
    for (;;) {
      if (signal.aborted) throw new AiError('canceled');
      if (remaining() <= 0) throw new AiError('timeout');
      const phase = parser.hasResult ? Math.min(idleMs, POST_RESULT_GRACE_MS) : first ? firstByteMs : idleMs;
      let step: IteratorResult<string>;
      try {
        step = await wait(iterator.next(), phase);
      } catch (error) {
        if (error instanceof ProcessOutputError) throw new AiError('bad_output', error.reason);
        throw error;
      }
      // An aborted run yields nothing more, even if lines were already buffered.
      if (signal.aborted) throw new AiError('canceled');
      if (step.done) break;
      first = false;
      for (const chunk of parser.push(step.value)) yield chunk;
    }

    const spawnError = await wait(proc.spawnError, POST_RESULT_GRACE_MS);
    if (spawnError) {
      const code = (spawnError as NodeJS.ErrnoException).code;
      throw new AiError(code === 'ENOENT' ? 'not_installed' : 'agent_failed', 'spawn failed');
    }
    const exit = await wait(proc.exit, Math.min(idleMs, POST_RESULT_GRACE_MS));
    if (this.disposed && !parser.hasResult) throw new AiError('interrupted');
    if (exit.code !== 0) throw new AiError('agent_failed', 'agent exited with an error');
    yield parser.end(Date.now() - startedAt);
  }

  // --- lifecycle ------------------------------------------------------------------------------

  async dispose(): Promise<void> {
    this.disposed = true;
    await killAll();
  }

  // --- internals ------------------------------------------------------------------------------

  private command(): { file: string; prefixArgs: string[] } | undefined {
    if (this.options.command) return this.options.command;
    if (this.options.bin) return { file: this.options.bin, prefixArgs: [] };
    const file = resolveClaudeBin(this.env, this.platform);
    return file ? { file, prefixArgs: [] } : undefined;
  }

  private async makeScratch(): Promise<string> {
    try {
      return await mkdtemp(path.join(this.options.scratchRoot ?? tmpdir(), 'snapdoc-ai-'));
    } catch {
      throw new AiError('agent_failed', 'could not create scratch directory');
    }
  }
}

async function removeDir(dir: string): Promise<void> {
  try {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // A scratch folder that cannot be removed is empty and under the temp folder; leave it.
  }
}

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ClaudeCliAdapter,
  ClaudeStreamParser,
  claudeArgv,
  claudeStdin,
  parseClaudeStream,
  providerEnv,
  resolveClaudeBin,
  type ClaudeCliOptions,
} from '../src/adapters/ai-claude-cli.js';
import { liveProcessCount } from '../src/adapters/process-runner.js';
import { AiError, type AiChunk, type AiRequest } from '../src/ports.js';

// Each test spawns real child processes; leave room above the request timeouts below.
vi.setConfig({ testTimeout: 45_000 });

const FAKE = fileURLToPath(new URL('./fixtures/ai/fake-claude.mjs', import.meta.url));
const recordingLines = (name: string) =>
  readFileSync(fileURLToPath(new URL(`./fixtures/ai/${name}.ndjson`, import.meta.url)), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '');

let work: string;
let counter = 0;
beforeAll(() => {
  work = mkdtempSync(path.join(tmpdir(), 'snapdoc-ai-test-'));
});
afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

const adapters: ClaudeCliAdapter[] = [];
afterEach(async () => {
  await Promise.all(adapters.splice(0).map((adapter) => adapter.dispose()));
});

interface Made {
  adapter: ClaudeCliAdapter;
  log: string;
  pidfile: string;
  scratchRoot: string;
  probes(): number;
  starts(): number;
}

function make(mode: string, options: ClaudeCliOptions = {}, extraEnv: NodeJS.ProcessEnv = {}): Made {
  const id = `t${counter++}`;
  const log = path.join(work, `${id}.log`);
  const pidfile = path.join(work, `${id}.pids`);
  const scratchRoot = path.join(work, `${id}-scratch`);
  mkdirSync(scratchRoot);
  const adapter = new ClaudeCliAdapter({
    command: { file: process.execPath, prefixArgs: [FAKE] },
    env: { ...process.env, FAKE_CLAUDE_MODE: mode, FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_PIDFILE: pidfile, ...extraEnv },
    scratchRoot,
    ...options,
  });
  adapters.push(adapter);
  const lines = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);
  return {
    adapter,
    log,
    pidfile,
    scratchRoot,
    probes: () => lines().filter((line) => !(JSON.parse(line) as { argv: string[] }).argv.includes('-p')).length / 2,
    starts: () => lines().length,
  };
}

const request = (over: Partial<AiRequest> = {}): AiRequest => ({
  runId: 'run-1',
  feature: 'rewrite',
  model: 'haiku',
  system: 'You edit prose.',
  user: 'Open settings and then you should select the security tab.',
  // Generous: under `npm test` every server test file runs at once and a fake-claude start can
  // take several seconds on Windows. Tests about timeouts pass their own small values.
  timeouts: { firstByteMs: 15_000, idleMs: 15_000, totalMs: 30_000 },
  ...over,
});

interface Drained {
  chunks: AiChunk[];
  error?: AiError;
}

async function drain(adapter: ClaudeCliAdapter, req = request(), signal = new AbortController().signal): Promise<Drained> {
  const chunks: AiChunk[] = [];
  try {
    for await (const chunk of adapter.stream(req, signal)) chunks.push(chunk);
    return { chunks };
  } catch (error) {
    if (!(error instanceof AiError)) throw error;
    return { chunks, error };
  }
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function until(check: () => boolean, ms = 5000): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return check();
}

// ---------------------------------------------------------------------------------------------

describe('claudeArgv / stdin', () => {
  it('is exactly the production argv, system prompt last', () => {
    expect(claudeArgv(request({ model: 'haiku', system: 'SYSTEM TEXT' }))).toEqual([
      '-p',
      '--safe-mode',
      '--strict-mcp-config',
      '--setting-sources', '',
      '--tools', '',
      '--no-session-persistence',
      '--model', 'haiku',
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--system-prompt', 'SYSTEM TEXT',
    ]);
  });

  it('claudeStdin is one JSON line holding the user text', () => {
    const line = claudeStdin('a\nb "c"');
    expect(line.endsWith('\n')).toBe(true);
    expect(line.indexOf('\n')).toBe(line.length - 1);
    expect(JSON.parse(line)).toEqual({
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: 'a\nb "c"' }] },
    });
  });

  it('escapes U+2028 and U+2029 so the stdin message stays one line for any line splitter', () => {
    const line = claudeStdin('a\u2028b\u2029c\r\nd');
    expect(/[\u2028\u2029\r]/.test(line)).toBe(false);
    expect(line.split('\n')).toHaveLength(2);
    expect(line).toContain('\\u2028');
    expect(line).toContain('\\u2029');
    expect((JSON.parse(line) as { message: { content: { text: string }[] } }).message.content[0]?.text).toBe('a\u2028b\u2029c\r\nd');
  });

  it('sends user text on stdin only, never in argv', async () => {
    const user = 'say "hi"\nsecond line --dangerous-flag `rm -rf /` $(whoami) \u65e5\u672c\u8a9e \ud83d\ude00 \\ end \u2028 \u2029 \r';
    const req = request({ user });
    const { chunks, error } = await drain(make('echo-argv-and-stdin').adapter, req);
    expect(error).toBeUndefined();
    const result = chunks[chunks.length - 1];
    expect(result?.type).toBe('result');
    const echoed = JSON.parse((result as { text: string }).text) as { argv: string[]; stdin: string };
    expect(echoed.argv).toEqual(claudeArgv(req));
    expect(echoed.argv.some((arg) => arg.includes('dangerous') || arg.includes('\u65e5\u672c'))).toBe(false);
    expect(echoed.stdin).toBe(claudeStdin(user));
    expect(echoed.stdin.split('\n')).toHaveLength(2); // one line plus the empty tail
  });
});

describe('resolveClaudeBin', () => {
  const has =
    (...files: string[]) =>
    (file: string) =>
      files.includes(file);

  it('takes an absolute CLAUDE_BIN that exists', () => {
    const env = { CLAUDE_BIN: 'C:\\tools\\claude.exe', PATH: 'C:\\other' };
    expect(resolveClaudeBin(env, 'win32', has('C:\\tools\\claude.exe', 'C:\\other\\claude.exe'))).toBe('C:\\tools\\claude.exe');
    expect(resolveClaudeBin({ CLAUDE_BIN: '/opt/claude' }, 'linux', has('/opt/claude'))).toBe('/opt/claude');
  });

  it('ignores CLAUDE_BIN when missing, relative or a script wrapper', () => {
    const exists = has('C:\\tools\\claude.cmd', 'C:\\tools\\claude.ps1', 'C:\\tools\\claude.bat', 'C:\\bin\\claude.exe');
    for (const CLAUDE_BIN of ['C:\\tools\\claude.cmd', 'C:\\tools\\claude.ps1', 'C:\\tools\\claude.bat', 'claude.exe', 'C:\\nope\\claude.exe']) {
      expect(resolveClaudeBin({ CLAUDE_BIN, PATH: 'C:\\bin' }, 'win32', exists)).toBe('C:\\bin\\claude.exe');
    }
  });

  it('finds claude.exe on PATH (any case of the PATH variable) on Windows, claude on POSIX', () => {
    expect(resolveClaudeBin({ Path: 'C:\\a;"C:\\b c"' }, 'win32', has('C:\\b c\\claude.exe'))).toBe('C:\\b c\\claude.exe');
    expect(resolveClaudeBin({ PATH: '/usr/bin:/home/u/bin' }, 'linux', has('/home/u/bin/claude'))).toBe('/home/u/bin/claude');
  });

  it('uses the npm wrapper sibling claude.exe next to a claude.cmd on PATH (Windows)', () => {
    const npm = 'C:\\Users\\u\\AppData\\Roaming\\npm';
    const sibling = `${npm}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`;
    expect(resolveClaudeBin({ PATH: npm }, 'win32', has(`${npm}\\claude.cmd`, sibling))).toBe(sibling);
  });

  it('never returns a .cmd, .bat or .ps1', () => {
    const npm = 'C:\\Users\\u\\AppData\\Roaming\\npm';
    const exists = has(`${npm}\\claude.cmd`, `${npm}\\claude.ps1`, `${npm}\\claude`);
    expect(resolveClaudeBin({ PATH: npm }, 'win32', exists)).toBeUndefined();
  });

  it('returns undefined when nothing is found', () => {
    expect(resolveClaudeBin({ PATH: '/usr/bin' }, 'linux', () => false)).toBeUndefined();
    expect(resolveClaudeBin({}, 'win32', () => true)).toBeUndefined();
  });

  it('skips relative PATH entries', () => {
    expect(resolveClaudeBin({ PATH: '.:bin' }, 'linux', () => true)).toBeUndefined();
  });
});

describe('providerEnv', () => {
  it('strips API keys, auth overrides, alternative providers and NODE_OPTIONS, keeps the rest', () => {
    const env = providerEnv({
      ANTHROPIC_API_KEY: 'k',
      ANTHROPIC_AUTH_TOKEN: 't',
      ANTHROPIC_BASE_URL: 'u',
      ANTHROPIC_MODEL: 'm',
      ANTHROPIC_CUSTOM_HEADERS: 'h',
      anthropic_lowercase: 'x',
      CLAUDE_CODE_USE_BEDROCK: '1',
      CLAUDE_CODE_USE_VERTEX: '1',
      CLAUDE_CODE_USE_FOUNDRY: '1',
      CLAUDE_CODE_SKIP_BEDROCK_AUTH: '1',
      CLAUDE_CODE_OAUTH_TOKEN: 'o',
      claude_code_oauth_refresh_token: 'o',
      CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: '3',
      CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR: '4',
      AWS_BEARER_TOKEN_BEDROCK: 'b',
      NODE_OPTIONS: '--require x',
      PATH: '/bin',
      HOME: '/home/u',
      USERPROFILE: 'C:\\Users\\u',
      APPDATA: 'a',
      LOCALAPPDATA: 'l',
      SystemRoot: 'C:\\Windows',
      TEMP: 't',
      TMP: 't',
      CLAUDE_CONFIG_DIR: 'c',
    });
    expect(Object.keys(env).sort()).toEqual(
      ['APPDATA', 'CLAUDE_CONFIG_DIR', 'HOME', 'LOCALAPPDATA', 'PATH', 'SystemRoot', 'TEMP', 'TMP', 'USERPROFILE'].sort(),
    );
  });

  it('does not mutate its input', () => {
    const input = { ANTHROPIC_API_KEY: 'k', PATH: 'p' };
    providerEnv(input);
    expect(input).toEqual({ ANTHROPIC_API_KEY: 'k', PATH: 'p' });
  });
});

describe('ClaudeStreamParser', () => {
  const ok = recordingLines('ok');
  const init = JSON.parse(ok[0] ?? '{}') as Record<string, unknown>;
  const resultLine = JSON.parse(ok[ok.length - 1] ?? '{}') as Record<string, unknown>;
  const j = (value: unknown) => JSON.stringify(value);
  const codeOf = (fn: () => unknown) => {
    try {
      fn();
    } catch (error) {
      return error instanceof AiError ? error.code : `other: ${String(error)}`;
    }
    return 'no error';
  };

  it('turns the recorded success stream into five text chunks and one result', () => {
    const chunks = parseClaudeStream(ok, 'haiku');
    expect(chunks.slice(0, 5).map((chunk) => (chunk as { delta: string }).delta)).toEqual([
      'Open ', 'Settings ', 'and select ', 'Security', '.',
    ]);
    expect(chunks[5]).toEqual({ type: 'result', text: 'Open Settings and select Security.', durationMs: 4379, model: 'haiku' });
    expect(chunks).toHaveLength(6);
  });

  it('uses the measured time when duration_ms is missing', () => {
    const { duration_ms: _drop, ...noDuration } = resultLine;
    const chunks = parseClaudeStream([j(init), j(noDuration)], 'haiku', 1234);
    expect(chunks).toEqual([{ type: 'result', text: 'Open Settings and select Security.', durationMs: 1234, model: 'haiku' }]);
  });

  it('ignores blank lines, rate_limit_event, other stream events and unknown types', () => {
    const parser = new ClaudeStreamParser('haiku');
    expect(parser.push(j(init))).toEqual([]);
    expect(parser.push('')).toEqual([]);
    expect(parser.push('   ')).toEqual([]);
    expect(parser.push(j({ type: 'rate_limit_event' }))).toEqual([]);
    expect(parser.push(j({ type: 'something_new', x: 1 }))).toEqual([]);
    expect(parser.push(j({ type: 'system', subtype: 'status' }))).toEqual([]);
    expect(parser.push(j({ type: 'stream_event', event: { type: 'message_start' } }))).toEqual([]);
    expect(parser.push(j({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{' } } }))).toEqual([]);
    expect(parser.push(j({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '' } } }))).toEqual([]);
    expect(parser.hasResult).toBe(false);
  });

  it('keeps the result until end() so a second result or bad exit can still fail the run', () => {
    const parser = new ClaudeStreamParser('haiku');
    parser.push(j(init));
    expect(parser.push(j(resultLine))).toEqual([]);
    expect(parser.hasResult).toBe(true);
    expect(codeOf(() => parser.push(j(resultLine)))).toBe('bad_output');
  });

  it('fails closed on isolation: apiKeySource not none, tools present, tools missing', () => {
    for (const bad of [
      { ...init, apiKeySource: 'ANTHROPIC_API_KEY' },
      { ...init, apiKeySource: undefined },
      { ...init, tools: ['Bash'] },
      { ...init, tools: undefined },
    ]) {
      expect(codeOf(() => new ClaudeStreamParser('haiku').push(j(bad)))).toBe('isolation_failed');
    }
  });

  it('yields no text before a verified init, and no success result before init', () => {
    const parser = new ClaudeStreamParser('haiku');
    const delta = j({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'hi' } } });
    expect(codeOf(() => parser.push(delta))).toBe('isolation_failed');
    expect(codeOf(() => new ClaudeStreamParser('haiku').push(j(resultLine)))).toBe('isolation_failed');
  });

  it('maps is_error results by api_error and text, never by subtype', () => {
    const signedOut = recordingLines('signed-out');
    expect(signedOut.map((line) => (JSON.parse(line) as { subtype?: string }).subtype)).toContain('success');
    expect(codeOf(() => parseClaudeStream(signedOut, 'haiku'))).toBe('not_logged_in');

    const withText = (extra: Record<string, unknown>) => [j(init), j({ ...resultLine, is_error: true, ...extra })];
    expect(codeOf(() => parseClaudeStream(withText({ result: 'Not logged in \u00b7 Please run /login' }), 'haiku'))).toBe('not_logged_in');
    expect(codeOf(() => parseClaudeStream(withText({ api_error: 'rate_limit_exceeded', result: 'x' }), 'haiku'))).toBe('rate_limited');
    expect(codeOf(() => parseClaudeStream(withText({ api_error: 'server_error', result: 'boom' }), 'haiku'))).toBe('agent_failed');
    expect(codeOf(() => parseClaudeStream(withText({ subtype: 'error_during_execution', result: 'boom' }), 'haiku'))).toBe('agent_failed');
  });

  it('rejects malformed JSON, non-objects, and untyped objects as bad_output', () => {
    for (const line of ['{not json', '[1,2]', '"text"', '42', 'null', '{"no":"type"}']) {
      expect(codeOf(() => new ClaudeStreamParser('haiku').push(line))).toBe('bad_output');
    }
  });

  it('rejects tool use (assistant block, stream block start, tool events) as bad_output', () => {
    const toolBlock = (type: string) => ({ type: 'assistant', message: { content: [{ type, id: 't', name: 'Bash' }] } });
    for (const type of ['tool_use', 'server_tool_use', 'mcp_tool_use']) {
      const parser = new ClaudeStreamParser('haiku');
      parser.push(j(init));
      expect(codeOf(() => parser.push(j(toolBlock(type))))).toBe('bad_output');
    }
    const parser = new ClaudeStreamParser('haiku');
    parser.push(j(init));
    const start = { type: 'stream_event', event: { type: 'content_block_start', index: 1, content_block: { type: 'tool_use' } } };
    expect(codeOf(() => parser.push(j(start)))).toBe('bad_output');
    expect(codeOf(() => parser.push(j({ type: 'tool_use' })))).toBe('bad_output');
  });

  it('rejects unusable results: non-boolean is_error, non-string result, empty, over 24,000 chars', () => {
    const lines = (result: Record<string, unknown>) => [j(init), j(result)];
    expect(codeOf(() => parseClaudeStream(lines({ ...resultLine, is_error: undefined }), 'haiku'))).toBe('bad_output');
    expect(codeOf(() => parseClaudeStream(lines({ ...resultLine, result: 42 }), 'haiku'))).toBe('bad_output');
    expect(codeOf(() => parseClaudeStream(lines({ ...resultLine, result: '  \n' }), 'haiku'))).toBe('bad_output');
    expect(codeOf(() => parseClaudeStream(lines({ ...resultLine, result: 'x'.repeat(24_001) }), 'haiku'))).toBe('bad_output');
    expect(parseClaudeStream(lines({ ...resultLine, result: 'x'.repeat(24_000) }), 'haiku')).toHaveLength(1);
  });

  it('rejects a result that did not stop at end_turn (max_tokens, refusal), accepts it absent or end_turn', () => {
    const lines = (stop: unknown) => [j(init), j({ ...resultLine, stop_reason: stop })];
    expect(codeOf(() => parseClaudeStream(lines('max_tokens'), 'haiku'))).toBe('bad_output');
    expect(codeOf(() => parseClaudeStream(lines('refusal'), 'haiku'))).toBe('bad_output');
    expect(parseClaudeStream(lines('end_turn'), 'haiku')).toHaveLength(1);
    expect(parseClaudeStream(lines(undefined), 'haiku')).toHaveLength(1);
    expect(parseClaudeStream(lines(null), 'haiku')).toHaveLength(1);
  });

  it('rejects streamed text past 24,000 chars', () => {
    const parser = new ClaudeStreamParser('haiku');
    parser.push(j(init));
    const delta = j({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'x'.repeat(12_001) } } });
    parser.push(delta);
    expect(codeOf(() => parser.push(delta))).toBe('bad_output');
  });

  it('a stream with no result ends as agent_failed', () => {
    expect(codeOf(() => parseClaudeStream(ok.slice(0, -1), 'haiku'))).toBe('agent_failed');
  });
});

describe('ClaudeCliAdapter.stream', () => {
  it('streams text deltas then one result (fake CLI)', async () => {
    const made = make('ok');
    const { chunks, error } = await drain(made.adapter);
    expect(error).toBeUndefined();
    expect(chunks.filter((c) => c.type === 'text')).toHaveLength(5);
    expect(chunks[5]).toMatchObject({ type: 'result', text: 'Open Settings and select Security.', model: 'haiku', durationMs: 4379 });
    expect(made.starts()).toBe(1);
    expect(readdirSync(made.scratchRoot)).toEqual([]); // scratch dir removed
    expect(liveProcessCount()).toBe(0);
  });

  it('runs with the provider environment (no API key, no NODE_OPTIONS) in an empty scratch cwd', async () => {
    const made = make('echo-argv-and-stdin', {}, { ANTHROPIC_API_KEY: 'sk-test-stripped', NODE_OPTIONS: '--no-warnings' });
    const { chunks, error } = await drain(made.adapter);
    expect(error).toBeUndefined();
    const echoed = JSON.parse((chunks[chunks.length - 1] as { text: string }).text) as {
      hasApiKey: boolean;
      hasNodeOptions: boolean;
      cwdEntries: string[];
    };
    expect(echoed.hasApiKey).toBe(false);
    expect(echoed.hasNodeOptions).toBe(false);
    expect(echoed.cwdEntries).toEqual([]);
  });

  it('does not spawn anything when constructed', () => {
    const made = make('ok');
    expect(made.adapter.provider).toBe('claude-cli');
    expect(made.starts()).toBe(0);
  });

  it('rejoins a multibyte character split across stdout chunks', async () => {
    const { chunks, error } = await drain(make('split-multibyte').adapter);
    expect(error).toBeUndefined();
    const text = 'h\u00e9llo \u65e5\u672c \ud83d\ude00 done';
    expect(chunks).toEqual([
      { type: 'text', delta: text },
      { type: 'result', text, durationMs: 4379, model: 'haiku' },
    ]);
  });

  it.each([
    ['api-key-source', 'isolation_failed'],
    ['tools-present', 'isolation_failed'],
    ['malformed', 'bad_output'],
    ['huge-line', 'bad_output'],
    ['tool-use', 'bad_output'],
    ['long-result', 'bad_output'],
    ['max-tokens', 'bad_output'],
    ['no-result', 'agent_failed'],
    ['error-result', 'agent_failed'],
    ['rate-limit-result', 'rate_limited'],
    ['signed-out', 'not_logged_in'],
  ])('mode %s fails with %s and never yields a result', async (mode, code) => {
    const made = make(mode);
    const { chunks, error } = await drain(made.adapter);
    expect(error?.code).toBe(code);
    expect(chunks.filter((chunk) => chunk.type === 'result')).toEqual([]);
    if (code === 'isolation_failed') expect(chunks).toEqual([]); // no text before init passed
    expect(readdirSync(made.scratchRoot)).toEqual([]);
    expect(liveProcessCount()).toBe(0);
  });

  it('a not_logged_in run clears the cached status', async () => {
    const made = make('signed-out');
    expect((await made.adapter.status()).reason).toBe('ready');
    await made.adapter.status();
    expect(made.probes()).toBe(1);
    expect((await drain(made.adapter)).error?.code).toBe('not_logged_in');
    await made.adapter.status();
    expect(made.probes()).toBe(2);
  });

  it('reports not_installed for a missing executable (spawn ENOENT)', async () => {
    const adapter = new ClaudeCliAdapter({
      command: { file: path.join(work, 'no-such-claude.exe'), prefixArgs: [] },
      scratchRoot: work,
    });
    adapters.push(adapter);
    expect((await drain(adapter)).error?.code).toBe('not_installed');
  });

  it('reports not_installed without spawning when no binary resolves', async () => {
    const adapter = new ClaudeCliAdapter({ env: { PATH: '' }, platform: process.platform, scratchRoot: work });
    adapters.push(adapter);
    expect((await drain(adapter)).error?.code).toBe('not_installed');
    expect(await adapter.status()).toEqual({ available: false, reason: 'not_installed', provider: 'claude-cli', label: 'Claude CLI' });
  });

  it('times out when nothing arrives within firstByteMs', async () => {
    const made = make('hang');
    const started = Date.now();
    const { error } = await drain(made.adapter, request({ timeouts: { firstByteMs: 300, idleMs: 5000, totalMs: 20000 } }));
    expect(error?.code).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(5000);
    expect(readdirSync(made.scratchRoot)).toEqual([]);
    expect(liveProcessCount()).toBe(0);
  });

  it('times out when the gap between lines exceeds idleMs, after yielding what arrived', async () => {
    const made = make('slow-after-first');
    const { chunks, error } = await drain(made.adapter, request({ timeouts: { firstByteMs: 5000, idleMs: 300, totalMs: 20000 } }));
    expect(chunks).toEqual([{ type: 'text', delta: 'Open ' }]);
    expect(error?.code).toBe('timeout');
  });

  it('times out on totalMs even though lines keep coming (first byte and idle limits are far away)', async () => {
    const made = make('stream-forever');
    // Lines arrive every 10 ms, so only the total limit can fire. Node start-up on a loaded machine
    // can eat part of it, so the assertion does not depend on how many chunks made it.
    const started = Date.now();
    const { error } = await drain(made.adapter, request({ timeouts: { firstByteMs: 30_000, idleMs: 30_000, totalMs: 2_000 } }));
    expect(error?.code).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(liveProcessCount()).toBe(0);
  });

  it.each(['second-result', 'bad-exit-after-result', 'hang-after-result'])(
    'delivers the result even if the process misbehaves afterwards (%s), then cleans up',
    async (mode) => {
      const made = make(mode, { exitWindowMs: 200 });
      const { chunks, error } = await drain(made.adapter);
      expect(error).toBeUndefined();
      expect(chunks[chunks.length - 1]).toMatchObject({ type: 'result', text: 'Open Settings and select Security.' });
      expect(liveProcessCount()).toBe(0);
      expect(readdirSync(made.scratchRoot)).toEqual([]);
    },
  );

  it('hands the consumer the result before the process is killed, then allows a natural-exit window', async () => {
    const made = make('hang-after-result', { exitWindowMs: 500 });
    const generator = made.adapter.stream(request(), new AbortController().signal);
    let result: AiChunk | undefined;
    for (;;) {
      const step = await generator.next();
      if (step.done) break;
      if (step.value.type === 'result') {
        result = step.value;
        break;
      }
    }
    expect(result).toMatchObject({ type: 'result', text: 'Open Settings and select Security.' });
    expect(liveProcessCount()).toBe(1); // the consumer holds the answer while the process still runs
    const closing = Date.now();
    await generator.return(undefined);
    expect(Date.now() - closing).toBeGreaterThanOrEqual(400); // waited for a natural exit first
    expect(liveProcessCount()).toBe(0);
    expect(readdirSync(made.scratchRoot)).toEqual([]);
  });

  it('does not wait out the exit window when the process exits by itself', async () => {
    const made = make('ok', { exitWindowMs: 20_000 });
    const started = Date.now();
    const { error } = await drain(made.adapter);
    expect(error).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('is canceled at once if the signal is already aborted, without spawning', async () => {
    const made = make('ok');
    const controller = new AbortController();
    controller.abort();
    expect((await drain(made.adapter, request(), controller.signal)).error?.code).toBe('canceled');
    expect(made.starts()).toBe(0);
  });

  it('cancel mid-stream stops yielding immediately and kills the process', async () => {
    const made = make('stream-forever');
    const controller = new AbortController();
    const chunks: AiChunk[] = [];
    let error: unknown;
    try {
      for await (const chunk of made.adapter.stream(request(), controller.signal)) {
        chunks.push(chunk);
        if (chunks.length === 2) controller.abort();
      }
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(AiError);
    expect((error as AiError).code).toBe('canceled');
    expect(chunks).toHaveLength(2); // nothing after the abort, even if more lines were buffered
    expect(readdirSync(made.scratchRoot)).toEqual([]);
    expect(liveProcessCount()).toBe(0);
  });

  it('cancel with hundreds of lines already buffered yields nothing after the abort', async () => {
    const made = make('burst-then-hang');
    const controller = new AbortController();
    const chunks: AiChunk[] = [];
    let error: unknown;
    try {
      for await (const chunk of made.adapter.stream(request(), controller.signal)) {
        chunks.push(chunk);
        if (chunks.length === 2) controller.abort();
      }
    } catch (e) {
      error = e;
    }
    expect((error as AiError | undefined)?.code).toBe('canceled');
    expect(chunks).toHaveLength(2); // 300 more delta lines were in the same write
    expect(liveProcessCount()).toBe(0);
    expect(readdirSync(made.scratchRoot)).toEqual([]);
  });

  it('cancel kills the process tree and removes the scratch directory', async () => {
    const made = make('spawn-grandchild-and-hang');
    const controller = new AbortController();
    const run = drain(made.adapter, request(), controller.signal);
    expect(await until(() => existsSync(made.pidfile))).toBe(true);
    const pids = JSON.parse(readFileSync(made.pidfile, 'utf8')) as { child: number; grandchild: number };
    expect(alive(pids.child) && alive(pids.grandchild)).toBe(true);
    controller.abort();
    expect((await run).error?.code).toBe('canceled');
    expect(await until(() => !alive(pids.child) && !alive(pids.grandchild))).toBe(true);
    expect(readdirSync(made.scratchRoot)).toEqual([]);
  });

  it('the consumer returning early kills the process and cleans up', async () => {
    const made = make('stream-forever');
    const generator = made.adapter.stream(request(), new AbortController().signal);
    const first = await generator.next();
    expect(first.done).toBe(false);
    await generator.return(undefined);
    expect(liveProcessCount()).toBe(0);
    expect(readdirSync(made.scratchRoot)).toEqual([]);
  });

  it('dispose refuses new runs, kills running ones, and is idempotent', async () => {
    const made = make('spawn-grandchild-and-hang');
    const run = drain(made.adapter);
    expect(await until(() => existsSync(made.pidfile))).toBe(true);
    const pids = JSON.parse(readFileSync(made.pidfile, 'utf8')) as { child: number; grandchild: number };
    await made.adapter.dispose();
    // dispose waits for the run's own cleanup: nothing left behind once it resolves
    expect(readdirSync(made.scratchRoot)).toEqual([]);
    expect(alive(pids.child) || alive(pids.grandchild)).toBe(false);
    await made.adapter.dispose();
    expect((await run).error?.code).toBe('interrupted');
    expect((await drain(made.adapter)).error?.code).toBe('agent_failed');
  });

  it('a dispose that lands while the scratch directory is being made starts no process', async () => {
    const made = make('ok');
    const run = drain(made.adapter); // runs synchronously up to its first await (mkdtemp)
    await made.adapter.dispose();
    expect((await run).error?.code).toBe('agent_failed');
    expect(made.starts()).toBe(0);
    expect(readdirSync(made.scratchRoot)).toEqual([]);
  });
});

describe('ClaudeCliAdapter.status', () => {
  it('is ready with only the semver version, and leaks nothing else', async () => {
    const status = await make('ok').adapter.status();
    expect(status).toEqual({ available: true, reason: 'ready', provider: 'claude-cli', label: 'Claude CLI', version: '2.1.336' });
    expect(JSON.stringify(status)).not.toMatch(/example|someone|max/i);
  });

  it('parses signed-out JSON even though auth status exits 1', async () => {
    expect(await make('auth-signed-out').adapter.status()).toEqual({
      available: false,
      reason: 'not_logged_in',
      provider: 'claude-cli',
      label: 'Claude CLI',
    });
  });

  it('is not_installed when the executable is missing', async () => {
    const adapter = new ClaudeCliAdapter({ command: { file: path.join(work, 'missing.exe'), prefixArgs: [] }, scratchRoot: work });
    adapters.push(adapter);
    expect((await adapter.status()).reason).toBe('not_installed');
  });

  it.each([
    ['auth-garbage', 'probe_failed'],
    ['version-garbage', 'probe_failed'],
  ])('mode %s is %s', async (mode, reason) => {
    expect((await make(mode).adapter.status()).reason).toBe(reason);
  });

  it.each(['auth-hang', 'version-hang'])('mode %s times out as probe_failed and leaves no process behind', async (mode) => {
    const made = make(mode, { probeTimeoutMs: 400 });
    const started = Date.now();
    expect((await made.adapter.status()).reason).toBe('probe_failed');
    expect(Date.now() - started).toBeLessThan(6000);
    expect(liveProcessCount()).toBe(0);
    expect(readdirSync(made.scratchRoot)).toEqual([]);
  });

  it('caches ready for 5 minutes and re-probes after, using the injected clock', async () => {
    let t = 1_000;
    const made = make('ok', { now: () => t });
    await made.adapter.status();
    expect(made.probes()).toBe(1);
    t += 4 * 60_000;
    await made.adapter.status();
    expect(made.probes()).toBe(1);
    t += 61_000; // 5 min 1 s after the probe
    await made.adapter.status();
    expect(made.probes()).toBe(2);
  });

  it('caches signed-out and failed results for only 60 s', async () => {
    let t = 1_000;
    const made = make('auth-signed-out', { now: () => t });
    await made.adapter.status();
    t += 59_000;
    await made.adapter.status();
    expect(made.probes()).toBe(1);
    t += 2_000;
    await made.adapter.status();
    expect(made.probes()).toBe(2);
  });

  it('force bypasses the cache', async () => {
    const made = make('ok', { now: () => 1_000 });
    await made.adapter.status();
    await made.adapter.status({ force: true });
    expect(made.probes()).toBe(2);
  });

  it('shares one pending probe among concurrent callers', async () => {
    const made = make('ok');
    const results = await Promise.all([made.adapter.status(), made.adapter.status(), made.adapter.status({ force: true })]);
    expect(made.probes()).toBe(1);
    expect(results[1]).toBe(results[0]);
    expect(results[2]).toBe(results[0]);
  });

  it('probes run `--version` and `auth status`', async () => {
    const made = make('ok');
    await made.adapter.status();
    const argvs = readFileSync(made.log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => (JSON.parse(line) as { argv: string[] }).argv);
    expect(argvs).toContainEqual(['--version']);
    expect(argvs).toContainEqual(['auth', 'status']);
  });
});

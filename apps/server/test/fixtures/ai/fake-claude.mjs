// Fake `claude` executable for tests. Run with `node fake-claude.mjs <claude argv>`.
// Never talks to a model. Mode comes from FAKE_CLAUDE_MODE:
//   run modes (argv has -p): ok, api-key-source, tools-present, signed-out, malformed, no-result,
//     huge-line, hang, slow-after-first, stream-forever, spawn-grandchild-and-hang,
//     echo-argv-and-stdin, split-multibyte, second-result, tool-use, bad-exit-after-result,
//     error-result, rate-limit-result, long-result, hang-after-result, burst-then-hang, max-tokens
//   probe modes (argv is --version or auth status): version-garbage, version-hang, auth-signed-out,
//     auth-garbage, auth-hang (anything else: version "2.1.336 (Claude Code)", signed in)
// Other env: FAKE_CLAUDE_LOG (append one JSON line per start), FAKE_CLAUDE_PIDFILE (grandchild mode).
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const mode = process.env.FAKE_CLAUDE_MODE ?? 'ok';
const here = fileURLToPath(import.meta.url);

if (argv[0] === '--sleep') {
  setInterval(() => {}, 1000);
} else {
  main();
}

function log() {
  if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ argv }) + '\n');
}

function hang() {
  setInterval(() => {}, 1000);
}

function out(text) {
  process.stdout.write(text);
}

function recording(name) {
  return readFileSync(new URL(`./${name}.ndjson`, import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line));
}

function emit(events) {
  for (const event of events) out(JSON.stringify(event) + '\n');
}

function main() {
  log();
  if (argv.includes('--version')) return version();
  if (argv[0] === 'auth') return auth();
  if (argv.includes('-p')) return run();
  process.exitCode = 2;
}

function version() {
  if (mode === 'version-hang') return hang();
  out(mode === 'version-garbage' ? 'hello there\n' : '2.1.336 (Claude Code)\n');
}

function auth() {
  if (mode === 'auth-hang') return hang();
  if (mode === 'auth-garbage') return out('this is not json\n');
  if (mode === 'auth-signed-out') {
    out(JSON.stringify({ loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' }, null, 2) + '\n');
    process.exitCode = 1;
    return;
  }
  out(
    JSON.stringify(
      {
        loggedIn: true,
        authMethod: 'claude.ai',
        apiProvider: 'firstParty',
        email: 'someone@example.invalid',
        orgName: 'Example Org',
        subscriptionType: 'max',
      },
      null,
      2,
    ) + '\n',
  );
}

function run() {
  let stdin = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => (stdin += chunk));
  process.stdin.on('end', () => play(stdin));
  process.stdin.on('error', () => {});
}

function play(stdin) {
  const ok = recording('ok');
  const init = ok[0];
  const result = ok[ok.length - 1];
  const deltas = ok.filter((event) => event.type === 'stream_event' && event.event?.delta?.type === 'text_delta');
  switch (mode) {
    case 'ok':
      return emit(ok);
    case 'api-key-source':
      return emit([{ ...init, apiKeySource: 'ANTHROPIC_API_KEY' }, ...ok.slice(1)]);
    case 'tools-present':
      return emit([{ ...init, tools: ['Bash', 'Read'] }, ...ok.slice(1)]);
    case 'signed-out':
      emit(recording('signed-out'));
      process.exitCode = 1;
      return;
    case 'malformed':
      emit([init]);
      return out('{this is not json\n');
    case 'no-result':
      return emit(ok.slice(0, -1));
    case 'huge-line':
      emit([init]);
      return out(JSON.stringify({ type: 'unknown', pad: 'a'.repeat(2 * 1024 * 1024) }) + '\n');
    case 'hang':
      return hang();
    case 'slow-after-first':
      emit([init, deltas[0]]);
      return hang();
    case 'stream-forever': {
      emit([init]);
      let i = 0;
      setInterval(() => emit([deltas[i++ % deltas.length]]), 10);
      return;
    }
    case 'burst-then-hang': {
      // init, two deltas, then 300 more delta lines in ONE write: many lines are buffered at once.
      const burst = [init, deltas[0], deltas[1]];
      for (let i = 0; i < 300; i++) burst.push(deltas[i % deltas.length]);
      out(burst.map((event) => JSON.stringify(event)).join('\n') + '\n');
      return hang();
    }
    case 'max-tokens':
      return emit([init, { ...result, stop_reason: 'max_tokens' }]);
    case 'spawn-grandchild-and-hang': {
      const grandchild = spawn(process.execPath, [here, '--sleep'], { stdio: 'ignore' });
      // Write under a temp name and rename, so a poller never sees a half-written file.
      writeFileSync(`${process.env.FAKE_CLAUDE_PIDFILE}.tmp`, JSON.stringify({ child: process.pid, grandchild: grandchild.pid }));
      renameSync(`${process.env.FAKE_CLAUDE_PIDFILE}.tmp`, process.env.FAKE_CLAUDE_PIDFILE);
      emit([init]);
      return hang();
    }
    case 'echo-argv-and-stdin':
      emit([init]);
      return emit([
        {
          ...result,
          result: JSON.stringify({
            argv,
            stdin,
            hasApiKey: 'ANTHROPIC_API_KEY' in process.env,
            hasNodeOptions: 'NODE_OPTIONS' in process.env,
            cwdEntries: readdirSync(process.cwd()),
          }),
        },
      ]);
    case 'split-multibyte': {
      const text = 'héllo 日本 😀 done';
      const line = Buffer.from(
        JSON.stringify({
          type: 'stream_event',
          event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
        }) + '\n',
        'utf8',
      );
      emit([init]);
      let at = 0;
      const timer = setInterval(() => {
        // Two bytes per write: every multibyte character is split across writes.
        process.stdout.write(line.subarray(at, at + 2));
        at += 2;
        if (at >= line.length) {
          clearInterval(timer);
          emit([{ ...result, result: text }]);
        }
      }, 1);
      return;
    }
    case 'second-result':
      return emit([...ok, result]);
    case 'tool-use':
      return emit([
        init,
        { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] } },
        result,
      ]);
    case 'bad-exit-after-result':
      emit(ok);
      process.exitCode = 1;
      return;
    case 'error-result':
      return emit([init, { ...result, is_error: true, api_error: 'server_error', result: 'Something broke' }]);
    case 'rate-limit-result':
      return emit([init, { ...result, is_error: true, api_error: 'rate_limit_exceeded', result: 'Limit reached' }]);
    case 'long-result':
      return emit([init, { ...result, result: 'x'.repeat(24_001) }]);
    case 'hang-after-result':
      emit(ok);
      return hang();
    default:
      process.exitCode = 3;
  }
}

// Cancellation probe: production argv, restricted env, kill the tree after the first text delta,
// then check that no process from the tree survives. Prints only metadata (no model text).
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const exe = path.join(process.env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
const env = {};
for (const [k, v] of Object.entries(process.env)) {
  if (k.startsWith('ANTHROPIC_') || k === 'NODE_OPTIONS' || k.startsWith('CLAUDE_CODE_USE_')) continue;
  env[k] = v;
}
const argv = ['-p', '--safe-mode', '--strict-mcp-config', '--setting-sources', '', '--tools', '', '--no-session-persistence',
  '--model', 'haiku', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
  '--system-prompt', 'You edit prose. Reply with only the rewritten text.'];
const mode = process.argv[2] ?? 'cancel';
const cwd = mkdtempSync(path.join(tmpdir(), 'snapdoc-ai-probe-'));
const t0 = Date.now();
const child = spawn(exe, argv, { shell: false, windowsHide: true, cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
const text = mode === 'cancel'
  ? 'Write a long, detailed, twelve-paragraph essay about the history of lighthouses.'
  : JSON.stringify({ task: 'rewrite', source_text: 'Open settings and then you should select the security tab.' });
child.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n');
child.stderr.resume();
let buf = '';
let deltas = 0;
let killed = false;
const out = { mode, pid: child.pid };
child.stdout.on('data', (chunk) => {
  buf += chunk.toString('utf8');
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const ev = JSON.parse(line);
    if (ev.type === 'system' && ev.subtype === 'init') {
      out.initMs = Date.now() - t0; out.tools = ev.tools; out.apiKeySource = ev.apiKeySource; out.version = ev.claude_code_version;
    }
    if (ev.type === 'stream_event' && ev.event?.delta?.type === 'text_delta') {
      deltas++;
      if (deltas === 1) out.firstDeltaMs = Date.now() - t0;
      if (mode === 'cancel' && deltas === 3 && !killed) {
        killed = true;
        out.killAtMs = Date.now() - t0;
        // List the tree before killing.
        const tree = execFileSync('powershell.exe', ['-NoProfile', '-Command',
          `Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${child.pid} } | Select-Object -ExpandProperty ProcessId`]).toString().trim();
        out.childrenBefore = tree ? tree.split(/\s+/).map(Number) : [];
        execFileSync(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      }
    }
    if (ev.type === 'result') {
      out.result = { is_error: ev.is_error, subtype: ev.subtype, num_turns: ev.num_turns, duration_ms: ev.duration_ms, duration_api_ms: ev.duration_api_ms, chars: typeof ev.result === 'string' ? ev.result.length : null };
    }
  }
});
child.on('exit', (code, signal) => {
  out.exit = { code, signal, ms: Date.now() - t0 };
  out.deltas = deltas;
  const alive = [child.pid, ...(out.childrenBefore ?? [])].filter((pid) => { try { process.kill(pid, 0); return true; } catch { return false; } });
  out.aliveAfterKill = alive;
  setTimeout(() => {
    try { rmSync(cwd, { recursive: true, force: true }); out.scratchRemoved = true; } catch (e) { out.scratchRemoved = String(e.code); }
    console.log(JSON.stringify(out, null, 1));
  }, 500);
});

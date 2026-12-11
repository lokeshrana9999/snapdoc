// Manual live smoke of the real Claude CLI through snapdoc's HTTP API (phase 4.5).
// Start the server first:  AI_ADAPTER=claude PORT=3917 SNAPDOC_WARM_RENDERER=0 DATA_DIR=<tmp> npm run start -w @snapdoc/server
// Then:                    node plans/ai-inline/probes/live-smoke.mjs [port]
// Prints metadata only (status, timings, event counts, result lengths) plus the two short answers.
import { execFileSync } from 'node:child_process';

const port = Number(process.argv[2] ?? 3917);
const base = `http://127.0.0.1:${port}`;
const headers = { 'content-type': 'application/json', 'x-snapdoc-ai': '1' };

async function waitHealthy() {
  for (let i = 0; i < 90; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('server did not become healthy');
}

function claudeProcs() {
  const out = execFileSync('tasklist.exe', ['/FI', 'IMAGENAME eq claude.exe', '/FO', 'CSV', '/NH']).toString();
  return out.split(/\r?\n/).filter((l) => l.includes('claude.exe')).length;
}

async function run(feature, selection, { cancelAfterDeltas } = {}) {
  const t0 = Date.now();
  const ac = new AbortController();
  const res = await fetch(`${base}/api/ai/run`, { method: 'POST', headers, body: JSON.stringify({ feature, selection }), signal: ac.signal });
  const out = { feature, http: res.status, events: {}, firstDeltaMs: null };
  if (!res.ok) { out.body = await res.json(); return out; }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, i); buf = buf.slice(i + 2);
        const data = frame.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
        if (!data) continue;
        const ev = JSON.parse(data);
        out.events[ev.type] = (out.events[ev.type] ?? 0) + 1;
        if (ev.type === 'meta') { out.provider = ev.provider; out.model = ev.model; }
        if (ev.type === 'delta' && out.firstDeltaMs === null) out.firstDeltaMs = Date.now() - t0;
        if (ev.type === 'result') { out.result = ev.text; out.durationMs = ev.durationMs; }
        if (ev.type === 'error') out.error = ev.code;
        if (cancelAfterDeltas && out.events.delta >= cancelAfterDeltas) {
          out.canceledAtMs = Date.now() - t0;
          ac.abort();
          throw new Error('canceled by smoke');
        }
      }
    }
  } catch (e) {
    if (!out.canceledAtMs) throw e;
  }
  out.wallMs = Date.now() - t0;
  return out;
}

await waitHealthy();
const report = {};
report.claudeProcsBefore = claudeProcs();
let t = Date.now();
report.status = await (await fetch(`${base}/api/ai/status`)).json();
report.statusMs = Date.now() - t;
report.guardNoHeader = (await fetch(`${base}/api/ai/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"feature":"rewrite","selection":"x"}' })).status;
report.rewrite = await run('rewrite', 'Open settings and then you should go ahead and select the security tab that is there.');
report.steps = await run('steps', 'Open Settings and select Security. Enable single sign-on, enter the identity provider URL, and save your changes. Test the connection before inviting your team.');
report.cancel = await run('rewrite', 'Rewrite this long paragraph about lighthouses, keeping every detail: '.concat('Lighthouses guided ships along dangerous coasts for centuries, using fire, then oil lamps, then electric lights and Fresnel lenses. '.repeat(30)), { cancelAfterDeltas: 2 });
await new Promise((r) => setTimeout(r, 6000));
report.claudeProcsAfterCancel = claudeProcs();
report.statusAfter = await (await fetch(`${base}/api/ai/status`)).json();
console.log(JSON.stringify(report, null, 1));

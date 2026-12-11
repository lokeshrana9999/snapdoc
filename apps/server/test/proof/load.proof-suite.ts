/**
 * Load: the real server as a child process (so event-loop lag is measured inside the server, not
 * in the test runner) takes 20 forced exports at once across the 3 samples while a client keeps
 * saving doc 01 every 200 ms and /api/health is sampled every 250 ms.
 *
 * Design note on hashes: an export renders an immutable version committed at request time. All 20
 * POSTs are accepted (and their versions committed) BEFORE the save loop starts, so each document
 * has exactly one version and "one pdfSha per document" is a real claim, while the saves land on
 * doc 01 for the whole time its exports render (the editor keeps working; the PDFs keep the
 * pre-edit text).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { DocDetail, ExportJob, Health, SaveDocResponse } from '@snapdoc/contracts';
import { DOC1, DOC2, DOC3, sha } from '../helpers.js';
import { pidAlive, percentile, sleep, startServer, waitFor, type ServerProcess } from './support.js';

const EXPORTS = 20;
const SAVE_EVERY_MS = 200;
const HEALTH_EVERY_MS = 250;
const FINISH_CAP_MS = 5 * 60_000;
/** Plan section 6: server event-loop lag p99 under 50 ms while exports run. */
const LAG_P99_BUDGET_MS = 50;
const DOCS = [DOC1, DOC2, DOC3] as const;
const OUT_DIR = fileURLToPath(new URL('../out/', import.meta.url));

let dataDir: string;
let server: ServerProcess | undefined;
beforeAll(() => { dataDir = mkdtempSync(path.join(tmpdir(), 'snapdoc-load-')); });
afterAll(async () => {
  await server?.kill();
  rmSync(dataDir, { recursive: true, force: true });
});

const round = (n: number, digits = 1): number => Math.round(n * 10 ** digits) / 10 ** digits;

it('20 forced exports finish cleanly while the editor keeps saving', async () => {
  const srv = server = await startServer(dataDir);
  const { api } = srv;

  const original = (await api.get<DocDetail>(`/api/docs/${DOC1}`)).body;

  // 0. Idle baseline. A timer cannot fire sooner than the OS tick (15.6 ms on Windows by default),
  // so an idle server already reads that much "lag"; the budget applies to the delay above it.
  // Wait for the boot warm-up (Chromium + print pipeline, in the renderer worker) to finish first.
  await waitFor('renderer warm-up', async () => ((await api.health()).body.browser.state === 'up' ? true : undefined), 60_000, 250);
  // 'up' is reported once Chromium runs; give the rest of the warm-up (bundle, highlighter) a moment.
  await sleep(1_000);
  // Same statistic as the run measurement: since-mark p99 over ~1.5 s of idle.
  await api.get<Health>('/api/health?markLag=1');
  await sleep(1_500);
  const lagBaseline = (await api.health()).body.eventLoopLagSinceMarkMs.p99;

  // 1. Accept every export first: all versions are committed before any save happens.
  // The run's lag measurement starts here, so it covers the POST burst too.
  await api.get<Health>('/api/health?markLag=1');
  const t0 = performance.now();
  const accepted = await Promise.all(Array.from({ length: EXPORTS }, (_, i) => api.startExport(DOCS[i % DOCS.length]!, true)));
  expect(new Set(accepted.map((job) => job.id)).size, 'forced exports are never deduplicated').toBe(EXPORTS);
  const versionsByDoc = new Map<string, Set<string>>();
  for (const job of accepted) {
    versionsByDoc.set(job.docId, (versionsByDoc.get(job.docId) ?? new Set()).add(job.versionId));
  }
  for (const [docId, versions] of versionsByDoc) expect(versions.size, `one version of ${docId}`).toBe(1);

  // 2. Health sampler and save loop run until every job has finished.
  let running = true;
  const health: { at: number; health: Health }[] = [];
  const sampler = (async () => {
    while (running) {
      const res = await api.health();
      if (res.status === 200) health.push({ at: performance.now() - t0, health: res.body });
      await sleep(HEALTH_EVERY_MS);
    }
  })();

  const saves: { ms: number; status: number }[] = [];
  let lastSaved = original.markdown;
  const saver = (async () => {
    const started = performance.now();
    for (let n = 1; running; n++) {
      const detail = (await api.get<DocDetail>(`/api/docs/${DOC1}`)).body;
      const markdown = `${original.markdown}\n\nLoad test save ${n}.\n`;
      const res = await api.request<SaveDocResponse>('PUT', `/api/docs/${DOC1}`, {
        json: { markdown }, headers: { 'if-match': `"${detail.rev}"` },
      });
      saves.push({ ms: res.ms, status: res.status });
      if (res.status === 200) lastSaved = markdown;
      await sleep(Math.max(0, started + n * SAVE_EVERY_MS - performance.now()));
    }
  })();

  // 3. Wait for all jobs (5 min cap).
  let jobs: ExportJob[];
  try {
    jobs = await Promise.all(accepted.map((job) => api.finish(job.id, FINISH_CAP_MS)));
  } finally {
    running = false;
    await Promise.all([sampler, saver]);
  }
  const wallMs = performance.now() - t0;
  const runLag = (await api.health()).body.eventLoopLagSinceMarkMs;

  // 4. Every job done, one hash per document, the file served matches the recorded hash.
  const failed = jobs.filter((job) => job.state !== 'done');
  expect(failed.map((job) => `${job.docId}: ${job.error}`), 'failed jobs').toEqual([]);
  expect(jobs.filter((job) => job.state === 'done')).toHaveLength(EXPORTS);
  for (const docId of DOCS) {
    const hashes = new Set(jobs.filter((job) => job.docId === docId).map((job) => job.pdfSha));
    expect(hashes.size, `one pdfSha for ${docId}: ${[...hashes].join(' ')}`).toBe(1);
  }
  for (const job of jobs) {
    const pdf = await api.pdf(job.id);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(sha(pdf), `PDF of ${job.id}`).toBe(job.pdfSha);
  }

  const lastStored = (await api.get<DocDetail>(`/api/docs/${DOC1}`)).body.markdown;

  // 5. Measurements. Everything is collected before any assertion, so a failure still prints the table.
  const saveMs = saves.map((save) => save.ms);
  const saveP95 = percentile(saveMs, 95);
  const samples = health.slice(1); // the first sample's window began before the burst
  const lagP99Max = Math.max(...samples.map(({ health: h }) => h.eventLoopLagMs.p99));
  // Plan section 6 budget: p99 of the event-loop delay over the whole run, above the idle tick.
  const lagOverIdle = round(runLag.p99 - lagBaseline, 2);
  const lagMax = Math.max(...samples.map(({ health: h }) => h.eventLoopLagMs.max));
  // Stall guard: the run p99 is one sample per timer firing, so a few long stalls barely move it.
  // Also require that almost every 250 ms window stays within the budget.
  const windowsOver = samples.filter(({ health: h }) => h.eventLoopLagMs.p99 - lagBaseline >= LAG_P99_BUDGET_MS).length;
  const windowsOverShare = round(windowsOver / Math.max(1, samples.length), 3);
  const peakRunning = Math.max(...health.map(({ health: h }) => h.queue.running));
  const concurrency = health[0]!.health.queue.concurrency;
  const peakQueued = Math.max(...health.map(({ health: h }) => h.queue.queued));
  const peakRssMb = Math.max(...health.map(({ health: h }) => h.memoryRssMb));
  const browserPids = [...new Set(health.map(({ health: h }) => h.browser.pid).filter((pid): pid is number => pid !== null))];
  const launches = Math.max(...health.map(({ health: h }) => h.browser.launches));
  const renderMs = jobs.map((job) => job.renderMs ?? 0);
  const worstLag = [...samples].sort((a, b) => b.health.eventLoopLagMs.p99 - a.health.eventLoopLagMs.p99).slice(0, 5)
    .map(({ at, health: h }) => `t=${round(at / 1000)}s p99=${h.eventLoopLagMs.p99} max=${h.eventLoopLagMs.max} running=${h.queue.running} queued=${h.queue.queued}`);
  const summary = {
    exports: { requested: EXPORTS, done: jobs.length - failed.length, failed: failed.length },
    wallTimeS: round(wallMs / 1000),
    renderMs: { p50: round(percentile(renderMs, 50), 0), p95: round(percentile(renderMs, 95), 0) },
    saves: { count: saves.length, p50Ms: round(percentile(saveMs, 50)), p95Ms: round(saveP95), maxMs: round(Math.max(...saveMs)) },
    eventLoopLagMs: {
      idleBaselineP99: lagBaseline, run: runLag, runP99OverIdle: lagOverIdle,
      worstWindowP99: lagP99Max, max: lagMax, windowsOverBudget: windowsOver, windows: samples.length, worstSamples: worstLag,
    },
    concurrency: { cap: concurrency, peakRunning, peakQueued },
    peakRssMb,
    browser: { pids: browserPids, launches },
    serverPid: srv.pid,
    pdfShaByDoc: Object.fromEntries(DOCS.map((docId) => [docId, jobs.find((job) => job.docId === docId)?.pdfSha])),
  };
  mkdirSync(OUT_DIR, { recursive: true });
  const summaryFile = path.join(OUT_DIR, 'load-summary.json');
  writeFileSync(summaryFile, `${JSON.stringify(summary, null, 2)}\n`);
  console.log([
    '',
    '| Load summary | |',
    '| --- | --- |',
    `| exports done | ${summary.exports.done} of ${EXPORTS} (failed ${summary.exports.failed}) |`,
    `| total wall time | ${summary.wallTimeS} s |`,
    `| render ms p50 / p95 | ${summary.renderMs.p50} / ${summary.renderMs.p95} |`,
    `| saves (${summary.saves.count}) p50 / p95 / max ms | ${summary.saves.p50Ms} / ${summary.saves.p95Ms} / ${summary.saves.maxMs} |`,
    `| event-loop lag over the run p50 / p99 / max ms (raw) | ${runLag.p50} / ${runLag.p99} / ${runLag.max} |`,
    `| idle baseline p99 / run p99 over idle | ${lagBaseline} / ${lagOverIdle} ms (budget ${LAG_P99_BUDGET_MS}) |`,
    `| worst 250 ms window p99 (raw) / windows over budget | ${lagP99Max} / ${windowsOver} of ${samples.length} |`,
    `| peak running / cap / peak queued | ${peakRunning} / ${concurrency} / ${peakQueued} |`,
    `| peak RSS | ${peakRssMb} MB |`,
    `| summary JSON | ${summaryFile} |`,
    ...worstLag.map((line) => `| worst lag sample | ${line} |`),
    '',
  ].join('\n'));

  // 6. Graceful stop (IPC 'shutdown' -> app.close()), then look for leftovers.
  const code = await srv.stop();
  for (const pid of browserPids) {
    await waitFor(`Chromium ${pid} to exit`, () => (pidAlive(pid) ? undefined : true), 15_000, 200).catch(() => undefined);
  }

  // 7. Assertions.
  expect(saves.length, 'saves during the run').toBeGreaterThanOrEqual(10);
  expect(saves.filter((save) => save.status !== 200).map((save) => save.status), 'non-200 saves').toEqual([]);
  expect(saveP95, `save p95 ${round(saveP95)} ms`).toBeLessThan(100);
  expect(lastStored, 'the last save is what is stored').toBe(lastSaved);
  expect(samples.length).toBeGreaterThan(5);
  // Budget on the delay above the idle baseline (timer tick). Soft, so a miss still reports the assertions below.
  expect.soft(lagOverIdle, `run event-loop lag p99 ${runLag.p99} ms raw, ${lagOverIdle} ms over the idle ${lagBaseline} ms; worst windows: ${worstLag.join(' | ')}`).toBeLessThan(LAG_P99_BUDGET_MS);
  expect.soft(windowsOverShare, `${windowsOver} of ${samples.length} 250 ms windows over the budget`).toBeLessThanOrEqual(0.1);
  expect(peakRunning, 'running jobs never exceed the cap').toBeLessThanOrEqual(concurrency);
  expect(peakRunning, 'the queue actually ran jobs in parallel').toBeGreaterThanOrEqual(2);
  expect(browserPids.length, 'a Chromium browser pid was reported').toBeGreaterThanOrEqual(1);
  expect(launches, 'browser launched once, never relaunched').toBe(1);
  expect(code, `server exit code (log ${srv.logFile})`).toBe(0);
  expect(browserPids.filter(pidAlive), 'leftover Chromium pids').toEqual([]);
  expect(pidAlive(srv.pid)).toBe(false);
}, 420_000);

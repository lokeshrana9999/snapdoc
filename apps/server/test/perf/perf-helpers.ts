/** Shared by the test:perf scenarios and the verify budgets: the perf server, counters and probes. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from 'playwright';
import { FakeAiAdapter } from '../../src/adapters/ai-fake.js';
import { editor, REPO_ROOT, removeDir, saved, startE2E, type E2E } from '../e2e/harness.js';
import { writeDatasets } from './datasets.js';

export type Metrics = Record<string, number>;
export const OUT = path.join(REPO_ROOT, 'apps', 'server', 'test', 'out');
export const RESULTS = path.join(OUT, 'perf-results.json');

const COMPONENTS = ['Shell', 'Editor', 'Toolbar', 'Outline', 'EditorStage', 'FlowCanvas', 'HistoryDrawer', 'ExportTray'];
const COUNTERS = ['tr:doc', 'tr:selection', 'tr:meta', 'headingsOf', 'decorations:codeLanguage', 'serialise'];

export const pct = (values: number[], p: number): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]! * 10) / 10;
};

export interface PerfServer {
  e2e: E2E;
  seedDir: string;
  close(): Promise<void>;
}

export async function startPerfServer(): Promise<PerfServer> {
  const seedDir = mkdtempSync(path.join(tmpdir(), 'snapdoc-perf-seed-'));
  writeDatasets(seedDir);
  const e2e = await startE2E({ ai: new FakeAiAdapter({ chunkDelayMs: 5 }), extraSeedDirs: [seedDir] });
  return {
    e2e,
    seedDir,
    async close() {
      await e2e.close();
      removeDir(seedDir);
    },
  };
}

/** A fresh page on `docId` with the perf counters on, editor ready and saved. */
export async function perfPage(e2e: E2E, docId: string): Promise<Page> {
  const page = await e2e.newPage();
  await page.goto(`${e2e.baseUrl}/?perf#/doc/${docId}`);
  await editor(page).waitFor({ state: 'visible', timeout: 60_000 });
  await saved(page, 60_000);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

export const reset = (page: Page): Promise<void> => page.evaluate(() => (window as never as { __snapdocPerf: { reset(): void } }).__snapdocPerf.reset());

/** Counters and key latencies since the last reset, flattened to Metrics. */
export async function collect(page: Page): Promise<Metrics> {
  const raw = await page.evaluate(() => {
    const p = (window as never as { __snapdocPerf: { counts: Record<string, number>; keys: number[] } }).__snapdocPerf;
    return { counts: { ...p.counts }, keys: [...p.keys] };
  });
  const out: Metrics = {};
  for (const c of COMPONENTS) out[`render:${c}`] = raw.counts[`render:${c}`] ?? 0;
  for (const c of COUNTERS) out[c] = raw.counts[c] ?? 0;
  if (raw.keys.length > 0) {
    out['key p50 ms'] = pct(raw.keys, 50);
    out['key p95 ms'] = pct(raw.keys, 95);
    out['key max ms'] = pct(raw.keys, 100);
  }
  return out;
}

export async function frames<T>(page: Page, prefix: string, gesture: () => Promise<T>): Promise<Metrics> {
  await page.evaluate(() => (window as never as { __snapdocPerf: { framesStart(): void } }).__snapdocPerf.framesStart());
  await gesture();
  await page.waitForTimeout(100);
  const deltas = await page.evaluate(() => (window as never as { __snapdocPerf: { framesStop(): number[] } }).__snapdocPerf.framesStop());
  return {
    [`${prefix} frame p95 ms`]: pct(deltas, 95),
    [`${prefix} frame max ms`]: pct(deltas, 100),
    [`${prefix} frames over 16.7 ms`]: deltas.filter((d) => d > 17.5).length,
  };
}

/** Put the caret at the end of the `index`th top-level paragraph. */
export async function caretInParagraph(page: Page, index: number): Promise<void> {
  const p = editor(page).locator(':scope > p').nth(index);
  await p.scrollIntoViewIfNeeded();
  await p.click();
  await page.keyboard.press('End');
}

/** Count outline rows (<li>) added to the DOM from now on: a remount shows up as an added row. */
export async function watchOutlineRows(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as never as { __outlineAdded: number; __outlineObserver?: MutationObserver };
    w.__outlineAdded = 0;
    w.__outlineObserver?.disconnect();
    const root = document.querySelector('[data-testid="outline"]');
    if (!root) throw new Error('no outline on screen');
    w.__outlineObserver = new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n instanceof HTMLElement) w.__outlineAdded += n.matches('li') ? 1 : n.querySelectorAll('li').length;
    });
    w.__outlineObserver.observe(root, { childList: true, subtree: true });
  });
}
export const outlineRowsMounted = (page: Page): Promise<number> => page.evaluate(() => (window as never as { __outlineAdded: number }).__outlineAdded);

export const TEXT = 'The quick brown fox jumps over the lazy dog while the admin saves settings. ';
export const typed = (n: number): string => TEXT.repeat(Math.ceil(n / TEXT.length)).slice(0, n);

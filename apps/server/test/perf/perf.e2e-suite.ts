/**
 * `npm run test:perf`: the frontend's work per user action, measured in the BUILT app opened with
 * `?perf` (see apps/web/src/perf.ts). Each scenario starts from a fresh page, resets the counters,
 * performs one action and records:
 *
 * - renders of Shell, Editor, Toolbar, Outline, EditorStage, FlowCanvas, HistoryDrawer, ExportTray
 * - ProseMirror transactions (doc / selection / meta), headingsOf, code-language decoration builds,
 *   markdown serialisations
 * - keydown-to-next-frame latency (p50 / p95 / max), frame times during gestures
 * - requests during a save
 *
 * Results go to test/out/perf-results.json (`scripts/perf-table.ts` turns them into a table). The
 * budgets suite (perf-budgets.e2e-suite.ts) asserts the pass/fail limits; this suite only measures.
 */
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { FakeAiAdapter } from '../../src/adapters/ai-fake.js';
import { dragNode, focusBlock, processToolbar, vacantCells } from '../e2e/flow-helpers.js';
import { editor, REPO_ROOT, removeDir, saved, startE2E, type E2E } from '../e2e/harness.js';
import { ANNOT, ANNOT_IMAGE, LONG, MAPS, SHOTS, writeDatasets } from './datasets.js';

export type Metrics = Record<string, number>;
export const OUT = path.join(REPO_ROOT, 'apps', 'server', 'test', 'out');
export const RESULTS = path.join(OUT, 'perf-results.json');

const COMPONENTS = ['Shell', 'Editor', 'Toolbar', 'Outline', 'EditorStage', 'FlowCanvas', 'HistoryDrawer', 'ExportTray'];
const COUNTERS = ['tr:doc', 'tr:selection', 'tr:meta', 'headingsOf', 'decorations:codeLanguage', 'serialise'];

const pct = (values: number[], p: number): number => {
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

const TEXT = 'The quick brown fox jumps over the lazy dog while the admin saves settings. ';
const typed = (n: number): string => TEXT.repeat(Math.ceil(n / TEXT.length)).slice(0, n);

const results: Record<string, Metrics> = {};
let server: PerfServer;

beforeAll(async () => {
  server = await startPerfServer();
}, 180_000);
afterAll(async () => {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(RESULTS, JSON.stringify(results, null, 2));
  console.log(`\n[perf] results written to ${RESULTS}`);
  await server?.close();
});

/** Run a scenario on a fresh page and store its metrics. */
async function scenario(name: string, docId: string, run: (page: Page) => Promise<Metrics | void>): Promise<void> {
  const page = await perfPage(server.e2e, docId);
  try {
    const extra = (await run(page)) ?? {};
    results[name] = { ...(await collect(page)), ...extra };
    console.log(`[perf] ${name}: ${JSON.stringify(results[name])}`);
  } finally {
    await page.context().close().catch(() => undefined);
  }
}

describe('test:perf scenarios', () => {
  it('type 200 chars mid-doc', async () => {
    await scenario('type 200 chars mid-doc', LONG, async (page) => {
      await caretInParagraph(page, 1000);
      await reset(page);
      await page.keyboard.type(typed(200), { delay: 25 });
      await page.waitForTimeout(400);
    });
  });

  it('type above the headings', async () => {
    await scenario('type above the headings', LONG, async (page) => {
      await caretInParagraph(page, 0);
      await watchOutlineRows(page);
      await reset(page);
      await page.keyboard.type(typed(60), { delay: 25 });
      await page.waitForTimeout(400);
      return { 'outline rows mounted': await outlineRowsMounted(page) };
    });
  });

  it('scroll the long doc', async () => {
    await scenario('scroll the long doc', LONG, async (page) => {
      const box = await page.locator('.snap-scroller').boundingBox();
      if (!box) throw new Error('no scroller');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await reset(page);
      return frames(page, 'scroll', async () => {
        for (let i = 0; i < 60; i++) {
          await page.mouse.wheel(0, 300);
          await page.waitForTimeout(16);
        }
      });
    });
  });

  it('caret moves', async () => {
    await scenario("caret moves (100 x ArrowDown, 30 ms apart)", LONG, async (page) => {
      await caretInParagraph(page, 500);
      await reset(page);
      // Paced like a held key (30 ms apart), so each latency is one key's cost, not a queue.
      for (let i = 0; i < 100; i++) {
        await page.keyboard.press('ArrowDown');
        await page.waitForTimeout(30);
      }
      await page.waitForTimeout(400);
    });
  });

  it('slash menu open and hover', async () => {
    await scenario('slash menu: open and hover every row', LONG, async (page) => {
      await caretInParagraph(page, 300);
      await page.keyboard.press('Enter');
      await reset(page);
      await page.keyboard.type('/');
      const rows = page.getByTestId('slash-menu').locator('[data-command]');
      await rows.first().waitFor();
      const n = await rows.count();
      for (let i = 0; i < n; i++) await rows.nth(i).hover();
      for (let i = n - 1; i >= 0; i--) await rows.nth(i).hover();
      await page.keyboard.press('Escape');
      return { 'rows hovered': 2 * n };
    });
  });

  it('one save cycle', async () => {
    await scenario('one save cycle (5 chars, wait for Saved)', LONG, async (page) => {
      await caretInParagraph(page, 200);
      const requests: string[] = [];
      page.on('request', (r) => {
        const url = new URL(r.url());
        if (url.pathname.startsWith('/api/')) requests.push(`${r.method()} ${url.pathname}`);
      });
      await reset(page);
      await page.keyboard.type('hello', { delay: 30 });
      await page.waitForTimeout(3000); // past the 400 ms debounce and 2 s max wait: one PUT lands
      await saved(page);
      const docPath = `/api/docs/${LONG}`;
      return {
        'PUT doc': requests.filter((r) => r === `PUT ${docPath}`).length,
        'GET /api/docs (list)': requests.filter((r) => r === 'GET /api/docs').length,
        'api requests': requests.filter((r) => !r.includes('/events')).length,
      };
    });
  });

  it('annotation pan, zoom and slider', async () => {
    await scenario('annotation: pan, zoom, slider', ANNOT, async (page) => {
      await editor(page).locator(`.image-view[data-image-name="${ANNOT_IMAGE}"] [role="button"]`).first().click();
      const dialog = page.getByRole('dialog', { name: /Edit image/ });
      const content = dialog.locator('.konvajs-content').first();
      await content.locator('canvas').first().waitFor({ timeout: 30_000 });
      await page.waitForTimeout(500);
      const box = await content.boundingBox();
      if (!box) throw new Error('no stage');
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      await page.mouse.move(cx, cy);
      await reset(page);
      const pan = await frames(page, 'pan', async () => {
        for (let i = 0; i < 60; i++) {
          await page.mouse.wheel(0, i < 30 ? 40 : -40);
          await page.waitForTimeout(16);
        }
      });
      const panRenders = (await collect(page))['render:EditorStage'] ?? 0;
      await reset(page);
      const zoom = await frames(page, 'zoom', async () => {
        await page.keyboard.down('Control');
        for (let i = 0; i < 30; i++) {
          await page.mouse.wheel(0, i < 15 ? -60 : 60);
          await page.waitForTimeout(16);
        }
        await page.keyboard.up('Control');
      });
      const zoomRenders = (await collect(page))['render:EditorStage'] ?? 0;
      // Select the centred mosaic blur (top item) and drag its Block size slider.
      await page.mouse.click(cx, cy);
      const slider = dialog.getByLabel('Block size');
      let slide: Metrics = {};
      let sliderRenders = -1;
      if (await slider.waitFor({ timeout: 5000 }).then(() => true, () => false)) {
        const sbox = await slider.boundingBox();
        if (sbox) {
          await reset(page);
          slide = await frames(page, 'slider', async () => {
            await page.mouse.move(sbox.x + 4, sbox.y + sbox.height / 2);
            await page.mouse.down();
            for (let i = 0; i <= 40; i++) {
              await page.mouse.move(sbox.x + 4 + ((sbox.width - 8) * i) / 40, sbox.y + sbox.height / 2);
              await page.waitForTimeout(16);
            }
            await page.mouse.up();
          });
          sliderRenders = (await collect(page))['render:EditorStage'] ?? 0;
        }
      }
      await reset(page);
      return { ...pan, ...zoom, ...slide, 'EditorStage renders: pan': panRenders, 'EditorStage renders: zoom': zoomRenders, 'EditorStage renders: slider': sliderRenders };
    });
  });

  it('map instruction typing and drag', async () => {
    await scenario('map: type an instruction, drag a node', MAPS, async (page) => {
      await page.locator('.flow-view').first().scrollIntoViewIfNeeded();
      await focusBlock(page);
      const input = processToolbar(page).locator('input[placeholder^="Change this map"]');
      await input.click();
      await reset(page);
      await page.keyboard.type('add a failed pilot branch after review', { delay: 25 });
      const typing = await collect(page);
      await page.keyboard.press('Escape');
      const cell = (await vacantCells(page))[0];
      const node = await page.evaluate(() => document.querySelector('.flow-view [data-part="hit"] g[data-node]')?.getAttribute('data-node') ?? '');
      await reset(page);
      let drag: Metrics = {};
      if (cell && node) drag = await frames(page, 'drag', () => dragNode(page, node, cell));
      const dragCounts = await collect(page);
      await reset(page);
      return {
        'FlowCanvas renders: typing': typing['render:FlowCanvas'] ?? 0,
        'Editor renders: typing': typing['render:Editor'] ?? 0,
        'typing key p95 ms': typing['key p95 ms'] ?? 0,
        ...drag,
        'FlowCanvas renders: drag': dragCounts['render:FlowCanvas'] ?? 0,
      };
    });
  });

  it('open History and switch versions', async () => {
    // Five versions to switch between.
    const { e2e } = server;
    for (let i = 1; i <= 5; i++) {
      const doc = await e2e.getDoc(SHOTS);
      await fetch(`${e2e.baseUrl}/api/docs/${SHOTS}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'if-match': `"${doc.rev}"` },
        body: JSON.stringify({ markdown: `${doc.markdown}\nVersion line ${i}.\n` }),
      });
      await fetch(`${e2e.baseUrl}/api/docs/${SHOTS}/versions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'manual', label: `perf ${i}` }) });
    }
    await scenario('History: open, switch 4 versions', SHOTS, async (page) => {
      await reset(page);
      const t0 = Date.now();
      await page.getByRole('button', { name: 'History' }).click();
      const drawer = page.getByRole('dialog', { name: 'Version history' });
      const rows = drawer.locator('[data-version-id]');
      await rows.nth(4).waitFor({ timeout: 30_000 });
      const open = Date.now() - t0;
      const switches: number[] = [];
      for (let i = 1; i <= 4; i++) {
        const t = Date.now();
        await rows.nth(i).click();
        await drawer.getByRole('region', { name: 'Text changes' }).waitFor();
        await page.waitForTimeout(50);
        switches.push(Date.now() - t);
      }
      return { 'open ms': open, 'switch p50 ms': pct(switches, 50), 'switch max ms': pct(switches, 100) };
    });
  });

  it('open the export tray', async () => {
    await scenario('export tray: export once, then type with it collapsed', LONG, async (page) => {
      await page.getByTestId('export-button').click();
      await page.locator('[aria-label="PDF ready"]').first().waitFor({ timeout: 120_000 });
      const toggle = page.getByTestId('export-tray-toggle');
      if ((await page.getByTestId('export-tray').getAttribute('data-open')) === 'true') await toggle.click();
      await caretInParagraph(page, 100);
      await reset(page);
      await page.keyboard.type(typed(40), { delay: 25 });
      await page.waitForTimeout(3000);
      const collapsedRows = await page.getByTestId('export-tray').locator('[data-testid="export-job"]').count();
      return { 'rows in DOM while collapsed': collapsedRows };
    });
  });

  it('cold load', async () => {
    const page = await server.e2e.newPage();
    try {
      const t0 = Date.now();
      await page.goto(`${server.e2e.baseUrl}/?perf#/doc/${LONG}`);
      await editor(page).waitFor({ state: 'visible', timeout: 60_000 });
      const visible = Date.now() - t0;
      await saved(page, 60_000);
      const js = await page.evaluate(() =>
        (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
          .filter((e) => e.name.endsWith('.js'))
          .reduce((sum, e) => sum + e.decodedBodySize, 0),
      );
      const counts = await collect(page);
      results['cold load (long doc)'] = { 'editor visible ms': visible, 'initial JS KB': Math.round(js / 1024), ...counts };
      console.log(`[perf] cold load: ${JSON.stringify(results['cold load (long doc)'])}`);
    } finally {
      await page.context().close().catch(() => undefined);
    }
  });
});

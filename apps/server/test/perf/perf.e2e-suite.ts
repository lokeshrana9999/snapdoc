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
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { dragNode, focusBlock, processToolbar, vacantCells } from '../e2e/flow-helpers.js';
import { editor, saved } from '../e2e/harness.js';
import { ANNOT, ANNOT_IMAGE, LONG, MAPS, SHOTS } from './datasets.js';
import { caretInParagraph, collect, frames, lastLoaf, OUT, type LongFrame, outlineRowsMounted, pct, perfPage, reset, RESULTS, startPerfServer, typed, watchOutlineRows, type Metrics, type PerfServer } from './perf-helpers.js';


const results: Record<string, Metrics> = {};
const longFrames: Record<string, LongFrame[]> = {};
let server: PerfServer;

beforeAll(async () => {
  server = await startPerfServer();
}, 180_000);
afterAll(async () => {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(RESULTS, JSON.stringify(results, null, 2));
  writeFileSync(RESULTS.replace(/\.json$/, '-long-frames.json'), JSON.stringify(longFrames, null, 2));
  console.log(`\n[perf] results written to ${RESULTS}`);
  await server?.close();
});

/** Run a scenario on a fresh page and store its metrics. */
async function scenario(name: string, docId: string, run: (page: Page) => Promise<Metrics | void>): Promise<void> {
  const page = await perfPage(server.e2e, docId);
  try {
    const extra = (await run(page)) ?? {};
    results[name] = { ...(await collect(page)), ...extra };
    if (lastLoaf.length > 0) longFrames[name] = lastLoaf;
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
      // PERF_PROFILE=<dir>: CPU profile of the key that opens the menu (diagnosis).
      const profileDir = process.env.PERF_PROFILE;
      const cdp = profileDir ? await page.context().newCDPSession(page) : null;
      if (cdp) {
        await cdp.send('Profiler.enable');
        await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
        await cdp.send('Profiler.start');
      }
      await page.keyboard.type('/');
      if (cdp) {
        await page.getByTestId('slash-menu').waitFor();
        await page.waitForTimeout(100);
        const { profile } = await cdp.send('Profiler.stop');
        mkdirSync(profileDir!, { recursive: true });
        writeFileSync(`${profileDir}/slash-open.cpuprofile`, JSON.stringify(profile));
      }
      const rows = page.getByTestId('slash-menu').locator('[data-command]');
      await rows.first().waitFor();
      const n = await rows.count();
      for (let i = 0; i < n; i++) await rows.nth(i).hover();
      for (let i = n - 1; i >= 0; i--) await rows.nth(i).hover();
      await page.keyboard.press('Escape');
      return { 'rows hovered': 2 * n };
    });
  });

  it('slash menu filtering', async () => {
    await scenario('slash menu: type a 6-char query with it open', LONG, async (page) => {
      await caretInParagraph(page, 300);
      await page.keyboard.press('End');
      await page.keyboard.type(' some words /');
      await page.getByTestId('slash-menu').waitFor();
      await page.waitForTimeout(200);
      await reset(page);
      // Paced like typing, so each key's cost is its own (the menu re-filters on every key).
      for (const ch of 'rewrit') {
        await page.keyboard.press(ch);
        await page.waitForTimeout(60);
      }
      await page.waitForTimeout(200);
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

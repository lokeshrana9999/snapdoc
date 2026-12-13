/**
 * Perf budgets (part of `npm run verify`, suite `perf`): pass/fail limits from the measured
 * after-numbers of the perf work (plans/perf), with headroom, so a regression fails CI.
 *
 * Counts are exact (they do not depend on machine speed). Latency and frame budgets carry a margin
 * because they do; frame times are rAF deltas, capped at vsync, so p95 above 17.5 ms means dropped
 * frames.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { imageSize } from 'image-size';
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_INLINE_PROMPT } from '@snapdoc/contracts';
import { DEMO_WRITING_ANSWERS, FakeAiAdapter } from '../../src/adapters/ai-fake.js';
import type { AiChunk } from '../../src/ports.js';
import { editor, saved } from '../e2e/harness.js';
import { frames as nextFrames } from '../e2e/motion-helpers.js';
import { ANNOT, ANNOT_IMAGE, LONG, SHOTS } from './datasets.js';
import { caretInParagraph, collect, frames, OUT, outlineRowsMounted, perfPage, previewFrames, reset, startPerfServer, typed, watchOutlineRows, type PerfServer } from './perf-helpers.js';

/** Keydown to next frame, p95, typing mid-doc in the 2,000-block document (ms). */
export const KEY_P95_BUDGET_MS = 40;
/** Annotation pan frame time p95 (ms): one frame at 60 Hz plus rAF jitter. */
export const PAN_FRAME_P95_BUDGET_MS = 17.5;
/**
 * Scroll frame time, worst frame (ms), 60 wheel steps down the 2,000-block document. Measured 16.8
 * in 4 of 4 runs once the page has settled; the budget allows one dropped frame (2 x 16.7) of
 * headroom and fails on the 50 ms stalls seen before.
 */
export const SCROLL_FRAME_MAX_BUDGET_MS = 33.4;
/**
 * One save's serialise on the 2,000-block document, worst of a 200-char typing run (ms). Was 50-70
 * (whole document every save); 1.3 measured with the per-block cache. ~4x headroom for slow runners.
 */
export const SERIALISE_MAX_BUDGET_MS = 5;
/**
 * Main-thread time per key with the slash menu open (Event Timing), typing a query. 12 ms p50 / 16.3
 * p95 before the AI rows shared one eligibility pass; 9.3 / 12.9 after (plain typing is ~8). Budget
 * is the after p95 plus a frame's worth of headroom.
 */
export const SLASH_FILTER_MAIN_P95_BUDGET_MS = 20;
/** Main-thread time of the `/` that opens the menu: ~30 ms measured (ProseMirror input + menu mount). */
export const SLASH_OPEN_MAIN_BUDGET_MS = 45;

let server: PerfServer;
const BURSTS = 10;
const DELTAS_PER_BURST = 20;
const TOTAL_DELTAS = BURSTS * DELTAS_PER_BURST;
let gates: Array<PromiseWithResolvers<void>> = [];

async function* writeBurst(): AsyncGenerator<AiChunk> {
  const current = gates;
  for (const gate of current.slice(0, BURSTS)) {
    await gate.promise;
    for (let i = 0; i < DELTAS_PER_BURST; i++) yield { type: 'text', delta: 'x' };
  }
  await current[BURSTS]!.promise;
  yield { type: 'result', text: DEMO_WRITING_ANSWERS.inline, durationMs: 1 };
}

beforeAll(async () => {
  server = await startPerfServer(new FakeAiAdapter({ chunkDelayMs: 0, respondWriting: writeBurst }));
}, 180_000);
afterAll(async () => {
  await server?.close();
});

async function onPage<T>(docId: string, run: (page: Page) => Promise<T>): Promise<T> {
  const page = await perfPage(server.e2e, docId);
  try {
    return await run(page);
  } finally {
    await page.context().close().catch(() => undefined);
  }
}

describe('perf budgets', () => {
  it('a body-only save renders neither Shell nor Editor and fetches no document list', async () => {
    await onPage(LONG, async (page) => {
      await caretInParagraph(page, 200);
      const requests: string[] = [];
      page.on('request', (r) => {
        const url = new URL(r.url());
        if (url.pathname.startsWith('/api/')) requests.push(`${r.method()} ${url.pathname}`);
      });
      await reset(page);
      await page.keyboard.type('hello', { delay: 30 });
      await page.waitForTimeout(3000);
      await saved(page);
      const m = await collect(page);
      expect(requests.filter((r) => r === `PUT /api/docs/${LONG}`), 'one save went out').toHaveLength(1);
      expect(m['render:Shell'], 'Shell renders during typing and saving').toBe(0);
      expect(m['render:Editor'], 'Editor renders during typing and saving').toBe(0);
      expect(requests.filter((r) => r === 'GET /api/docs'), 'list GETs after a body-only save').toEqual([]);
    });
  });

  it('typing above the headings remounts no outline row and walks no headings on caret moves', async () => {
    await onPage(LONG, async (page) => {
      await caretInParagraph(page, 0);
      await watchOutlineRows(page);
      await reset(page);
      await page.keyboard.type(typed(30), { delay: 25 });
      await page.waitForTimeout(300);
      expect(await outlineRowsMounted(page), 'outline rows mounted while typing above the headings').toBe(0);
      await caretInParagraph(page, 500);
      await reset(page);
      for (let i = 0; i < 20; i++) {
        await page.keyboard.press('ArrowDown');
        await page.waitForTimeout(30);
      }
      const m = await collect(page);
      expect(m['headingsOf'], 'headingsOf calls on selection-only transactions').toBe(0);
      expect(m['decorations:codeLanguage'], 'code-language scans on selection-only transactions').toBe(0);
    });
  });

  it(`typing mid-doc: keydown-to-frame p95 under ${KEY_P95_BUDGET_MS} ms`, async () => {
    await onPage(LONG, async (page) => {
      await caretInParagraph(page, 1000);
      await reset(page);
      await page.keyboard.type(typed(120), { delay: 25 });
      await page.waitForTimeout(400);
      const m = await collect(page);
      expect(m['key p95 ms']).toBeLessThan(KEY_P95_BUDGET_MS);
    });
  });

  it('privacy (F34): an outline thumbnail of a masked screenshot shows the mask, never the original', async () => {
    await onPage(SHOTS, async (page) => {
      // Step 3's screenshot has a mask at native (400, 120, 260 x 60); its thumbnail must be the composite.
      const row = page.getByTestId('outline').getByText('Step 3', { exact: true }).locator('xpath=ancestor::li[1]');
      await row.scrollIntoViewIfNeeded();
      const thumb = row.locator('canvas.snap-ol-thumb');
      await thumb.waitFor({ timeout: 15_000 });
      expect(await row.locator('img.snap-ol-thumb').count(), 'no raw image for an edited screenshot').toBe(0);
      const source = imageSize(readFileSync(path.join(server.seedDir, SHOTS, 'images', 'shot-03.png')));
      const pixel = await thumb.evaluate(
        async (el, at) => {
          const canvas = el as HTMLCanvasElement;
          for (let i = 0; i < 50 && canvas.width <= 1; i++) await new Promise((r) => setTimeout(r, 100));
          const scale = canvas.width / at.w;
          const data = canvas.getContext('2d')!.getImageData(Math.round(530 * scale), Math.round(150 * scale), 1, 1).data;
          return [data[0], data[1], data[2], data[3]];
        },
        { w: source.width },
      );
      expect(pixel, 'the masked region is the opaque mask colour #263638').toEqual([0x26, 0x36, 0x38, 255]);
    });
  });

  it(`typing 200 chars mid-doc: no frame over 50 ms, each save serialises within ${SERIALISE_MAX_BUDGET_MS} ms`, async () => {
    await onPage(LONG, async (page) => {
      await caretInParagraph(page, 1000);
      await reset(page);
      await page.keyboard.type(typed(200), { delay: 25 });
      await page.waitForTimeout(1500); // let the last debounced save run
      const m = await collect(page);
      expect(m['serialise calls'], 'saves were serialised').toBeGreaterThan(0);
      expect(m['serialise max ms']).toBeLessThanOrEqual(SERIALISE_MAX_BUDGET_MS);
      expect(m['long frames (>50 ms)'] ?? 0, 'long animation frames while typing').toBe(0);
    });
  });

  it(`slash menu: opening within ${SLASH_OPEN_MAIN_BUDGET_MS} ms and each query key within ${SLASH_FILTER_MAIN_P95_BUDGET_MS} ms of main-thread time (p95)`, async () => {
    await onPage(LONG, async (page) => {
      await caretInParagraph(page, 300);
      await page.keyboard.press('End');
      await page.keyboard.type(' some words ');
      await page.waitForTimeout(200);
      await reset(page);
      await page.keyboard.press('/');
      await page.getByTestId('slash-menu').waitFor();
      await page.waitForTimeout(200);
      const open = await collect(page);
      expect(open['key main-thread p95 ms'] ?? 0, 'opening key').toBeLessThanOrEqual(SLASH_OPEN_MAIN_BUDGET_MS);
      expect(open['slash:writingSite'], 'one check on open').toBe(1);
      expect(open['ai:writingProjection']).toBe(0);
      await reset(page);
      let checks = 0;
      for (const ch of 'writex') {
        await page.keyboard.press(ch);
        await page.waitForTimeout(60);
        const current = (await collect(page))['slash:writingSite']!;
        expect(current - checks, 'at most one check for the new query state and range').toBeLessThanOrEqual(1);
        checks = current;
      }
      await page.waitForTimeout(200);
      const filter = await collect(page);
      expect(filter['keys with main-thread timing'] ?? 0, 'query keys timed').toBeGreaterThan(0);
      expect(filter['key main-thread p95 ms']).toBeLessThanOrEqual(SLASH_FILTER_MAIN_P95_BUDGET_MS);
      expect(filter['slash:writingSite'], 'writing site checked during filtering').toBeGreaterThan(0);
      expect(filter['slash:writingSite'], 'at most one writing site check per key').toBeLessThanOrEqual(6);
      expect(filter['ai:writingProjection'], 'context projected only after confirmation').toBe(0);
      await page.keyboard.press('Backspace');
      await page.keyboard.press('Enter');
      await page.locator('[data-testid="ai-card"][data-phase="compose"]').waitFor();
      expect((await collect(page))['ai:writingProjection']).toBe(1);
    });
  });

  it.each(['no-preference', 'reduce'] as const)('writing deltas and acceptance stay within budget with motion %s', async (motion) => {
    gates = Array.from({ length: BURSTS + 1 }, () => Promise.withResolvers<void>());
    try {
      await onPage(LONG, async (page) => {
        await page.emulateMedia({ reducedMotion: motion });
        await page.getByTestId('ai-button').waitFor();
        const saves: string[] = [];
        page.on('request', (request) => {
          if (request.method() === 'PUT' && new URL(request.url()).pathname === `/api/docs/${LONG}`) saves.push(request.url());
        });
        await caretInParagraph(page, 20);
        await page.keyboard.type('x');
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('Control+j');
        const card = page.getByTestId('ai-card');
        await card.getByRole('textbox').waitFor(); // warm the lazy card
        await card.getByRole('button', { name: 'Cancel' }).click();
        await expect.poll(() => saves.length).toBe(1);
        await saved(page);
        const quiet = ['render:Shell', 'render:Editor', 'tr:doc', 'tr:meta', 'tr:selection', 'headingsOf', 'serialise'] as const;
        const controls = await collect(page);
        for (const metric of quiet) expect(controls[metric], `positive control for ${metric}`).toBeGreaterThan(0);

        await page.keyboard.press('Control+j');
        await card.getByRole('textbox').fill(DEMO_INLINE_PROMPT);
        await card.getByRole('button', { name: 'Generate' }).click();
        await page.locator('[data-testid="ai-card"][data-phase="streaming"]').waitFor();
        await reset(page);
        saves.length = 0;
        await page.evaluate(() => (window as unknown as { __snapdocPerf: { framesStart(): void } }).__snapdocPerf.framesStart());
        for (let i = 0; i < BURSTS; i++) {
          await nextFrames(page, 1);
          gates[i]!.resolve();
          await expect.poll(async () => (await previewFrames(page)).received).toBe((i + 1) * DELTAS_PER_BURST);
        }
        await nextFrames(page, 2);
        const during = await previewFrames(page);
        expect(during.received).toBe(200);
        expect(during.final).toEqual([]);
        if (motion === 'reduce') expect(during.partial).toEqual([]);
        else {
          expect(during.partial.length).toBeGreaterThan(0);
          expect(new Set(during.partial).size, 'at most one committed preview per frame').toBe(during.partial.length);
        }
        const m = await collect(page);
        for (const metric of quiet) expect(m[metric], metric).toBe(0);
        expect(saves).toEqual([]);
        expect(await card.getByRole('button', { name: 'Accept' }).count()).toBe(0);

        gates[BURSTS]!.resolve();
        const accept = card.getByRole('button', { name: 'Accept' });
        await accept.waitFor();
        expect(await card.getByTestId('ai-suggestion').textContent()).toContain(DEMO_WRITING_ANSWERS.inline);
        expect((await collect(page))['tr:doc']).toBe(0);
        expect(saves).toEqual([]);
        const terminal = await previewFrames(page);
        expect(terminal.final).toHaveLength(1);
        expect(terminal.partial).toEqual(during.partial);
        expect(terminal.partial).not.toContain(terminal.final[0]);
        const preparation = await collect(page);
        expect(preparation['ai:prepareInsertion calls']).toBe(1);
        expect(preparation['ai:insertionCodec calls']).toBe(1);
        expect(preparation['ai:prepareInsertion max ms'], 'main-thread preparation stays below a long task').toBeLessThan(50);
        mkdirSync(OUT, { recursive: true });
        writeFileSync(path.join(OUT, `perf-ai-writing-${motion}.json`), JSON.stringify({
          ...terminal,
          prepareInsertionMs: preparation['ai:prepareInsertion max ms'],
          codecWorkerMs: preparation['ai:insertionCodec max ms'],
        }, null, 2));
        await accept.click();
        await nextFrames(page, 2);
        expect(await previewFrames(page)).toEqual(terminal);
        expect((await collect(page))['tr:doc']).toBe(1);
        const samples = await page.evaluate(() => (window as unknown as { __snapdocPerf: { framesStop(): number[] } }).__snapdocPerf.framesStop());
        expect(samples.length, 'the browser ran at least ten animation frames').toBeGreaterThanOrEqual(BURSTS);
        await saved(page);
      });
    } finally {
      for (const gate of gates) gate.resolve();
    }
  });

  it(`scrolling the long doc: worst frame within ${SCROLL_FRAME_MAX_BUDGET_MS} ms`, async () => {
    await onPage(LONG, async (page) => {
      const box = await page.locator('.snap-scroller').boundingBox();
      if (!box) throw new Error('no scroller');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await reset(page);
      const m = await frames(page, 'scroll', async () => {
        for (let i = 0; i < 60; i++) {
          await page.mouse.wheel(0, 300);
          await page.waitForTimeout(16);
        }
      });
      expect(m['scroll frame max ms']).toBeLessThanOrEqual(SCROLL_FRAME_MAX_BUDGET_MS);
    });
  });

  it(`annotation pan: frame p95 within ${PAN_FRAME_P95_BUDGET_MS} ms`, async () => {
    await onPage(ANNOT, async (page) => {
      await editor(page).locator(`.image-view[data-image-name="${ANNOT_IMAGE}"] [role="button"]`).first().click();
      const content = page.getByRole('dialog', { name: /Edit image/ }).locator('.konvajs-content').first();
      await content.locator('canvas').first().waitFor({ timeout: 30_000 });
      await page.waitForTimeout(500);
      const box = await content.boundingBox();
      if (!box) throw new Error('no stage');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      const m = await frames(page, 'pan', async () => {
        for (let i = 0; i < 60; i++) {
          await page.mouse.wheel(0, i < 30 ? 40 : -40);
          await page.waitForTimeout(16);
        }
      });
      expect(m['pan frame p95 ms']).toBeLessThanOrEqual(PAN_FRAME_P95_BUDGET_MS);
    });
  });
});

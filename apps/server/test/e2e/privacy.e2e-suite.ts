/**
 * Phase 7.5d Privacy in a real browser (built web app), under both reduced-motion preferences.
 *
 * On sample 03's billing screenshot (local fake OCR with five known candidates): Suggest
 * redactions, tick two and mask them as ONE undo step, Undo (both gone) and Redo (both back),
 * dismiss one, "Mask all N" as one more step, then save, export, and read the exported PDF's
 * embedded image: every pixel under a mask is the flat #263638, the dismissed candidate's region is
 * the original pixels, and nothing but the masks was ever saved. Candidates and masks stay distinct
 * (dashed translucent box vs opaque fill) and nothing animates under `reduce`. The 4K log and the
 * tall checkout screenshot stay inspectable: suggestions run, and the stage zooms and pans.
 *
 * No fixed sleeps: every wait is on a condition.
 */
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { AI_HEADER, type Box, type EditLayer, type RedactionResponse } from '@snapdoc/contracts';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { FakeOcrAdapter, SAMPLE03_LINES } from '../../src/adapters/ocr-fake.js';
import type { OcrLine } from '../../src/ports.js';
import { embeddedImages } from '../pdf/check.js';
import { DOC2, DOC3, SEED_DIR, VIEWPORT, WEB_DIST, editor, nearImage, removeDir, saved } from './harness.js';
import { frames, settleAnimations } from './motion-helpers.js';

const IMAGE = 'billing-redaction-screen.png';
const TALL = 'checkout-fullpage-tall.png';
const LOG4K = 'delivery-logs-4k.png';
const MASK_RGB = [0x26, 0x36, 0x38] as const;

const w = (text: string, x: number, y: number, width: number, height: number) => ({ text, box: { x, y, w: width, h: height } });
/** The three S4 targets of sample 03, plus a customer id, and an email in the empty right half of the card. */
const LINES: OcrLine[] = [
  ...SAMPLE03_LINES,
  { words: [w('cus_Q9x7M2kLp8812A', 575, 548, 285, 24)] },
  { words: [w('ops@northstarlabs.io', 1400, 425, 300, 24)] },
];

interface Running {
  baseUrl: string;
  browser: Browser;
  dataDir: string;
  close(): Promise<void>;
}

async function start(): Promise<Running> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'snapdoc-privacy-e2e-'));
  const app = buildApp({ dataDir, seedDir: SEED_DIR, webDist: WEB_DIST, logger: false, ocr: new FakeOcrAdapter({ lines: LINES }) });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('server did not bind a TCP port');
  const browser = await chromium.launch({ headless: true });
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    browser,
    dataDir,
    async close() {
      await browser.close().catch(() => undefined);
      await app.close().catch(() => undefined);
      removeDir(dataDir);
    },
  };
}

type Motion = 'no-preference' | 'reduce';

/** expect.poll with room for a debounced save and a round trip (vitest's default is one second). */
const until = <T,>(fn: () => T | Promise<T>, options: { message?: string } = {}) =>
  expect.poll(fn, { timeout: 20_000, interval: 100, ...options });

describe.each(['no-preference', 'reduce'] as const)('privacy masks (reducedMotion: %s)', (motion: Motion) => {
  let run: Running;
  beforeAll(async () => {
    run = await start();
  });
  afterAll(async () => {
    await run?.close();
  });

  async function newPage(): Promise<Page> {
    const context = await run.browser.newContext({ viewport: VIEWPORT, acceptDownloads: true, reducedMotion: motion });
    context.setDefaultTimeout(20_000);
    const page = await context.newPage();
    page.on('pageerror', (e) => console.error(`[privacy] page error: ${e.message}`));
    return page;
  }

  async function openDoc(page: Page, docId: string): Promise<void> {
    await page.goto(`${run.baseUrl}/#/doc/${docId}`);
    await editor(page).waitFor({ state: 'visible' });
    await saved(page);
  }

  async function openImageEditor(page: Page, name: string): Promise<Locator> {
    // The screenshot may be far below the fold: it is drawn (and clickable) only once scrolled near.
    const view = await nearImage(editor(page).locator(`.image-view[data-image-name="${name}"]`).first());
    await view.locator('[role="button"]').first().click();
    const dialog = page.getByRole('dialog', { name: /Edit image/ });
    await dialog.locator('.konvajs-content canvas').first().waitFor({ timeout: 30_000 });
    await dialog.getByRole('button', { name: /^Mask \(M\)$/ }).waitFor();
    // The stage lays out in a few frames: wait until its box stops changing.
    let previous = '';
    for (let stable = 0; stable < 2; ) {
      const key = JSON.stringify(await dialog.locator('.konvajs-content').first().boundingBox());
      stable = key === previous ? stable + 1 : 0;
      previous = key;
      await frames(page, 3);
    }
    return dialog;
  }

  const layerOf = async (doc: string, image: string): Promise<EditLayer | null> => {
    const res = await fetch(`${run.baseUrl}/api/docs/${doc}/edits/${image}`, { cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GET edits -> ${res.status}`);
    return (await res.json()) as EditLayer;
  };
  const masksOf = (l: EditLayer | null) => (l?.items ?? []).filter((i) => i.type === 'mask') as unknown as { id: string; box: Box }[];

  /** A box of the image in viewport pixels (stage position and zoom), from the live Konva stage. */
  const screenRect = (page: Page, box: Box) =>
    page.evaluate((b: Box) => {
      const K = (window as unknown as { Konva?: { stages: { x(): number; y(): number; scaleX(): number; container(): HTMLElement }[] } }).Konva;
      const stage = K?.stages.at(-1);
      if (!stage) throw new Error('no Konva stage');
      const c = stage.container().getBoundingClientRect();
      const s = stage.scaleX();
      return { x: c.left + stage.x() + b.x * s, y: c.top + stage.y() + b.y * s, w: b.w * s, h: b.h * s };
    }, box);

  const candidateCount = (page: Page) =>
    page.evaluate(() => (window as unknown as { Konva?: { stages: { find(s: string): unknown[] }[] } }).Konva?.stages.at(-1)?.find('.redaction-suggestion').length ?? -1);

  async function pixelAt(png: Buffer, x: number, y: number): Promise<number[]> {
    const img = await loadImage(png);
    const canvas = createCanvas(img.width, img.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    return [...ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data];
  }
  const near = (a: number[], b: readonly number[], tol: number) => b.every((v, i) => Math.abs((a[i] ?? 0) - v) <= tol);

  it('masks by selection, undoes and redoes as one step, masks all, dismisses one, exports flattened pixels', async () => {
    const page = await newPage();
    await openDoc(page, DOC3);
    const dialog = await openImageEditor(page, IMAGE);

    // 1. Suggest: five candidates, all UI state. Nothing in the layer.
    await dialog.getByRole('button', { name: 'Suggest redactions' }).click();
    const list = dialog.getByRole('list', { name: 'Suggested redactions' });
    await list.waitFor({ timeout: 30_000 });
    const rows = list.locator('li');
    await until(() => rows.count()).toBe(5);
    const res = await fetch(`${run.baseUrl}/api/docs/${DOC3}/images/${IMAGE}/redactions`, { method: 'POST', headers: { [AI_HEADER]: '1' } });
    const found = (await res.json()) as RedactionResponse;
    expect(found.suggestions).toHaveLength(5);
    expect(await candidateCount(page)).toBe(5);
    expect(await layerOf(DOC3, IMAGE)).toBeNull();
    if (motion === 'reduce') await until(async () => (await settleAnimations(page)).length, { message: 'no animation with candidates shown' }).toBe(0);

    // Candidates draw as dashed translucent boxes, never as opaque fills.
    const shot = await page.screenshot();
    for (const s of found.suggestions) {
      const r = await screenRect(page, s.box);
      const centre = await pixelAt(shot, r.x + r.w / 2, r.y + r.h / 2);
      expect(near(centre, MASK_RGB, 12), `candidate ${s.kind} is not an opaque mask (pixel ${centre})`).toBe(false);
    }
    const dashed = await page.evaluate(() => {
      const K = (window as unknown as { Konva?: { stages: { find(s: string): { findOne(s: string): { dash(): number[] } | undefined }[] }[] } }).Konva;
      return (K?.stages.at(-1)?.find('.redaction-suggestion') ?? []).map((g) => g.findOne('Rect')?.dash().length ?? 0);
    });
    expect(dashed.every((n) => n > 0), 'every candidate border is dashed').toBe(true);

    // 2. Mask two by selection: ONE undo step.
    await rows.filter({ hasText: 'IBAN' }).getByRole('checkbox').check();
    await rows.filter({ hasText: 'Tax ID' }).getByRole('checkbox').check();
    await dialog.getByRole('button', { name: 'Mask selected 2' }).click();
    await until(async () => masksOf(await layerOf(DOC3, IMAGE)).length, { message: 'two masks saved' }).toBe(2);
    await until(() => rows.count()).toBe(3);
    expect(await candidateCount(page)).toBe(3);

    // 3. Undo: both gone at once, the candidates come back. Redo: both back.
    await dialog.getByRole('button', { name: 'Undo' }).click();
    await until(async () => masksOf(await layerOf(DOC3, IMAGE)).length, { message: 'undo removes both masks' }).toBe(0);
    await until(() => rows.count()).toBe(5);
    await dialog.getByRole('button', { name: 'Redo' }).click();
    await until(async () => masksOf(await layerOf(DOC3, IMAGE)).length, { message: 'redo brings both back' }).toBe(2);
    await until(() => rows.count()).toBe(3);

    // 4. Dismiss one (the email on the right): it leaves the list and is never drawn.
    const email = found.suggestions.find((s) => s.kind === 'email')!;
    expect(email, 'the fake OCR line found an email').toBeDefined();
    const emailRow = rows.filter({ hasText: 'Email address' });
    await emailRow.getByRole('button', { name: 'Dismiss Email address' }).click();
    await until(() => rows.count()).toBe(2);

    // 5. Mask all 2: one more step; Undo removes just those two.
    await dialog.getByRole('button', { name: 'Mask all 2' }).click();
    await until(async () => masksOf(await layerOf(DOC3, IMAGE)).length, { message: 'four masks saved' }).toBe(4);
    await dialog.getByText('All 5 suggestions handled.').waitFor();
    await dialog.getByRole('button', { name: 'Undo' }).click();
    await until(async () => masksOf(await layerOf(DOC3, IMAGE)).length, { message: 'one undo drops the two from Mask all' }).toBe(2);
    await dialog.getByRole('button', { name: 'Redo' }).click();
    await until(async () => masksOf(await layerOf(DOC3, IMAGE)).length, { message: 'redo restores them' }).toBe(4);
    const layer = await layerOf(DOC3, IMAGE);
    if (motion === 'reduce') await until(async () => (await settleAnimations(page)).length, { message: 'no animation with masks drawn' }).toBe(0);

    // Masks are opaque on screen, and distinct from the dashed candidates; the dismissed one is plain image.
    await frames(page, 2);
    const after = await page.screenshot();
    const masks = masksOf(layer);
    for (const m of masks) {
      const r = await screenRect(page, m.box);
      const centre = await pixelAt(after, r.x + r.w / 2, r.y + r.h / 2);
      expect(near(centre, MASK_RGB, 12), `mask ${m.id} is the flat mask colour on screen (pixel ${centre})`).toBe(true);
    }
    expect(await candidateCount(page)).toBe(0);

    // Only masks were saved: no candidate, no dismissed box, nothing else.
    expect(layer!.items.map((i) => i.type)).toEqual(['mask', 'mask', 'mask', 'mask']);
    expect(JSON.stringify(layer)).not.toMatch(/candidate|dismiss|suggest|email|iban/i);
    for (const m of masks) expect(overlap(m.box, email.box), 'no mask over the dismissed candidate').toBe(0);

    await dialog.getByRole('button', { name: 'Done' }).click();
    await dialog.waitFor({ state: 'detached' });
    await saved(page);

    // 6. Export, then read the PDF's embedded image: the masked pixels are the flat colour.
    await page.getByTestId('export-button').click();
    const jobRow = page.locator('[data-testid="export-job"]').first();
    await jobRow.waitFor({ state: 'attached' });
    const jobId = await jobRow.getAttribute('data-job-id');
    await page.waitForFunction(
      (id) => ['done', 'failed', 'canceled'].includes(document.querySelector(`[data-testid="export-job"][data-job-id="${id}"]`)?.getAttribute('data-state') ?? ''),
      jobId,
      { timeout: 120_000 },
    );
    expect(await jobRow.getAttribute('data-state')).toBe('done');
    const pdfRes = await fetch(`${run.baseUrl}/api/exports/${jobId}/pdf`);
    expect(pdfRes.status).toBe(200);
    const pdf = Buffer.from(await pdfRes.arrayBuffer());

    const embedded = embeddedImages(pdf).filter((i) => i.width === 2560 && i.height === 1440);
    expect(embedded, 'one flattened 2560x1440 image in the PDF').toHaveLength(1);
    const image = embedded[0]!;
    expect(image.filter).toBe('FlateDecode');
    const rgb = inflateSync(image.bytes);
    expect(rgb).toHaveLength(2560 * 1440 * 3);

    // Every pixel under every mask is the mask colour (lossless here; tolerance 2 covers a re-encode).
    for (const m of masks) {
      let worst = 0;
      for (let y = m.box.y; y < m.box.y + m.box.h; y++) {
        for (let x = m.box.x; x < m.box.x + m.box.w; x++) {
          const i = (y * 2560 + x) * 3;
          worst = Math.max(worst, Math.abs(rgb[i]! - MASK_RGB[0]), Math.abs(rgb[i + 1]! - MASK_RGB[1]), Math.abs(rgb[i + 2]! - MASK_RGB[2]));
        }
      }
      expect(worst, `mask ${m.id}: worst channel distance from #263638`).toBeLessThanOrEqual(2);
    }

    // The dismissed candidate's region is the original image, pixel for pixel (within rounding).
    const original = await loadImage(readFileSync(path.join(SEED_DIR, DOC3, 'images', IMAGE)));
    const oc = createCanvas(2560, 1440);
    const octx = oc.getContext('2d');
    octx.drawImage(original, 0, 0);
    const b = email.box;
    const src = octx.getImageData(b.x, b.y, b.w, b.h).data;
    let total = 0;
    for (let y = 0; y < b.h; y++) {
      for (let x = 0; x < b.w; x++) {
        const i = ((b.y + y) * 2560 + b.x + x) * 3;
        const j = (y * b.w + x) * 4;
        total += Math.abs(rgb[i]! - src[j]!) + Math.abs(rgb[i + 1]! - src[j + 1]!) + Math.abs(rgb[i + 2]! - src[j + 2]!);
      }
    }
    expect(total / (b.w * b.h * 3), 'dismissed region unchanged').toBeLessThan(1);

    await page.context().close();
  });

  it.each([
    [DOC2, LOG4K, 3840, 2160],
    [DOC3, TALL, 1920, 3740],
  ] as const)('%s / %s stays inspectable: suggestions run within limits, and the stage zooms and pans', async (doc, image, width, height) => {
    const page = await newPage();
    await openDoc(page, doc);
    const dialog = await openImageEditor(page, image);
    const percent = async () => Number.parseInt((await dialog.locator('.snap-an-percent').innerText()).replace('%', ''), 10);
    const stageAt = () =>
      page.evaluate(() => {
        const K = (window as unknown as { Konva?: { stages: { x(): number; y(): number }[] } }).Konva;
        const s = K?.stages.at(-1);
        return s ? { x: s.x(), y: s.y() } : null;
      });

    await dialog.getByRole('button', { name: 'Suggest redactions' }).click();
    await dialog.getByRole('region', { name: 'Redaction suggestions' }).waitFor({ timeout: 30_000 });
    expect(await dialog.getByRole('alert').count(), 'no error alert').toBe(0);

    const fit = await percent();
    expect(fit, `${width}x${height} fits the workspace`).toBeLessThan(100);
    for (let i = 0; i < 6; i++) await dialog.getByRole('button', { name: 'Zoom in' }).click();
    await until(percent).toBeGreaterThan(fit * 2);
    const before = await stageAt();
    const box = (await dialog.locator('.konvajs-content').first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(60, 240);
    await until(async () => JSON.stringify(await stageAt())).not.toBe(JSON.stringify(before));
    await dialog.getByRole('button', { name: 'Fit' }).click();
    await until(percent).toBe(fit);
    await dialog.getByRole('button', { name: 'Done' }).click();
    await dialog.waitFor({ state: 'detached' });
    await page.context().close();
  });
});

function overlap(a: Box, b: Box): number {
  const w2 = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h2 = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return w2 * h2;
}

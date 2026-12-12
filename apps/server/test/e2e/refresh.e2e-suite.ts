/**
 * Phase 7.5d Refresh (`npm run test:maintenance`), in the BUILT web app under both
 * `prefers-reduced-motion` values: swap a screenshot and carry its marks over.
 *
 * - same shape: Replace is available at once; the image, the marks (at the scaled positions) and a
 *   "Replaced screenshot" version are stored; Undo and a History restore bring the old image and marks back;
 * - a different shape needs an explicit confirmation (a placement or "Looks right"), lists the marks that
 *   fall outside, and places the marks by the chosen placement;
 * - Cancel and Escape send nothing: the saved markdown, the layer's bytes and the original's bytes are
 *   identical afterwards, and focus returns to the Swap image button;
 * - the Old/New preview crossfades with opacity only over 240 ms (no-preference) and switches with no
 *   animation at all (reduce).
 *
 * The server is the source of truth for every assertion. Waits are on roles, attributes and polling:
 * no fixed sleeps.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { etagForRev, type EditLayer, type VersionDetail, type VersionSummary } from '@snapdoc/contracts';
import type { Locator, Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFailed } from 'vitest';
import { MOTIONS, newFlowPage, pageErrors, until, type Motion } from './flow-helpers.js';
import { caretToEnd, DOC3, editor, makePng, nearImage, openDoc, startE2E, waitForMarkdown, type E2E } from './harness.js';
import { OUT_DIR, runningNow } from './motion-helpers.js';

const IMAGE = 'billing-redaction-screen.png';
/** The sample's original is 2560 x 1440. */
const OLD_W = 2560;
const OLD_H = 1440;

interface PngFile {
  name: string;
  mimeType: 'image/png';
  buffer: Buffer;
  /** The server's content-addressed name for these bytes. */
  stored: string;
}

function pngFile(width: number, height: number, color: string): PngFile {
  const buffer = makePng(width, height, color);
  const stored = `${createHash('sha256').update(buffer).digest('hex').slice(0, 16)}.png`;
  return { name: `new-${width}x${height}.png`, mimeType: 'image/png', buffer, stored };
}

/** Same shape as the sample (16:9), half the size: stretch maps every mark by exactly 0.5. */
const SAME_SHAPE = () => pngFile(1280, 720, '#2f80ed');
/** A square: a different shape. */
const SQUARE = () => pngFile(1000, 1000, '#8a5cf6');

/** vitest's expect.poll gives up after 1 s by default: a browser needs longer than that. */
const poll = <T>(read: () => T | Promise<T>) => expect.poll(read, { timeout: 15_000, interval: 100 });

let e2e: E2E;
/** The document and the billing screenshot's layer as the suite sets them up. */
let baseline: { markdown: string; layer: EditLayer };

const docImage = (page: Page, name: string): Locator => editor(page).locator(`.image-view[data-image-name="${name}"]`).first();
const swapDialog = (page: Page): Locator => page.getByRole('dialog', { name: 'Swap screenshot' });
const replaceButton = (dialog: Locator): Locator => dialog.getByRole('button', { name: 'Replace', exact: true });
const swapBanner = (page: Page): Locator => page.getByRole('alert').filter({ hasText: 'Swapped the screenshot' });

async function versions(): Promise<VersionSummary[]> {
  const res = await fetch(`${e2e.baseUrl}/api/docs/${DOC3}/versions`);
  return (await res.json()) as VersionSummary[];
}

async function versionDetail(id: string): Promise<VersionDetail> {
  const res = await fetch(`${e2e.baseUrl}/api/docs/${DOC3}/versions/${id}`);
  return (await res.json()) as VersionDetail;
}

/** The layer file exactly as the server stores it (text, so "byte-identical" means something). */
async function layerText(name = IMAGE): Promise<string | null> {
  const res = await fetch(`${e2e.baseUrl}/api/docs/${DOC3}/edits/${name}`, { cache: 'no-store' });
  return res.status === 404 ? null : res.text();
}

async function originalSha(name = IMAGE): Promise<string> {
  const res = await fetch(`${e2e.baseUrl}/api/docs/${DOC3}/images/${name}`);
  return createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex');
}

// ---------------------------------------------------------------------------------------------
// Marks: drawn through the annotator, as a person would
// ---------------------------------------------------------------------------------------------

async function stageSettled(dialog: Locator): Promise<void> {
  let previous = '';
  await until('the annotator stage to stop moving', async () => {
    const key = JSON.stringify(await dialog.locator('.konvajs-content').first().boundingBox());
    const same = key === previous;
    previous = key;
    return same;
  });
}

async function drawMarks(page: Page): Promise<void> {
  // The screenshot is far below the fold: it is drawn (and clickable) only once scrolled near.
  await (await nearImage(docImage(page, IMAGE))).locator('[role="button"]').first().click();
  const dialog = page.getByRole('dialog', { name: /Edit image/ });
  await dialog.locator('.konvajs-content canvas').first().waitFor({ timeout: 30_000 });
  await dialog.getByRole('button', { name: /^Rectangle/ }).waitFor();
  await stageSettled(dialog);
  const box = (await dialog.locator('.konvajs-content').first().boundingBox())!;
  const at = (fx: number, fy: number) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });

  await dialog.getByRole('button', { name: /^Rectangle/ }).click();
  const from = at(0.35, 0.35);
  const to = at(0.6, 0.6);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await dialog.getByRole('button', { name: /^Delete/ }).waitFor(); // the new rectangle is selected

  await dialog.getByRole('button', { name: /^Step/ }).click();
  const click = at(0.28, 0.5);
  await page.mouse.click(click.x, click.y);
  await until('the rectangle and the step to be stored', async () => ((await e2e.getEdit(DOC3, IMAGE))?.items.length ?? 0) === 2);

  await dialog.getByRole('button', { name: 'Done' }).click();
  await dialog.waitFor({ state: 'detached' });
}

// ---------------------------------------------------------------------------------------------
// Driving the swap
// ---------------------------------------------------------------------------------------------

/** Click "Swap image" on `name`, choose `file` in the file picker, and wait for the dialog. */
async function openSwap(page: Page, name: string, file: PngFile): Promise<Locator> {
  const swap = docImage(page, name).getByRole('button', { name: /^Swap image/ });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 10_000 }), swap.click({ timeout: 10_000 })]).catch(
    async (error: unknown) => {
      const seen = await page.evaluate(() => ({
        images: Array.from(document.querySelectorAll('.image-view')).map((el) => ({
          name: el.getAttribute('data-image-name'),
          buttons: Array.from(el.querySelectorAll('button')).map((b) => b.getAttribute('aria-label') ?? b.textContent),
        })),
        dialogs: Array.from(document.querySelectorAll('[role="dialog"]')).map((d) => d.getAttribute('aria-label')),
        inert: document.getElementById('root')?.hasAttribute('inert'),
      }));
      throw new Error(`could not open the file picker for ${name}: ${(error as Error).message.split('\n')[0]} | page: ${JSON.stringify(seen)}`);
    },
  );
  await chooser.setFiles({ name: file.name, mimeType: file.mimeType, buffer: file.buffer });
  const dialog = swapDialog(page);
  await dialog.waitFor();
  return dialog;
}

/** The dialog finished uploading and placing the marks: it rests on `previewing` or `confirming`. */
async function previewReady(dialog: Locator, phase: 'previewing' | 'confirming'): Promise<void> {
  await dialog.locator(`xpath=self::*[@data-phase="${phase}"]`).waitFor();
  await dialog.locator('.swap-layer[data-layer="new"] canvas').waitFor();
}

/** A person's view of the dialog toggle. */
const viewButton = (dialog: Locator, which: 'Old' | 'New'): Locator => dialog.getByRole('button', { name: which, exact: true });

/**
 * True when a mostly-red pixel (the default mark colour; the sample is flat blue) lies within a few px of `at`
 * (image px) on the canvas of `selector`, or anywhere on it when `at` is null.
 */
function markProbe(
  page: Page,
  selector: string,
  imageWidth: number,
  at: { x: number; y: number } | null,
): Promise<{ hit: boolean; canvas: string; at: string }> {
  return page.evaluate(
    ({ selector: sel, imageWidth: iw, at: pt }) => {
      const canvas = document.querySelector<HTMLCanvasElement>(sel);
      if (!canvas) return { hit: false, canvas: 'no canvas', at: '' };
      const k = canvas.width / iw;
      const x = pt ? Math.round(pt.x * k) : 0;
      const y = pt ? Math.round(pt.y * k) : 0;
      const box = pt ? { x: Math.max(0, x - 3), y: Math.max(0, y - 4), w: 7, h: 9 } : { x: 0, y: 0, w: canvas.width, h: canvas.height };
      const data = canvas.getContext('2d')!.getImageData(box.x, box.y, box.w, box.h).data;
      let hit = false;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i]! > 150 && data[i]! - data[i + 2]! > 40) hit = true;
      }
      return { hit, canvas: `${canvas.width}x${canvas.height}`, at: pt ? `(${x}, ${y})` : 'anywhere' };
    },
    { selector, imageWidth, at },
  );
}

/** Wait until a mostly-red pixel (the default mark colour) shows near `at` (image px), or anywhere when `at` is null. */
async function expectMark(page: Page, what: string, selector: string, imageWidth: number, at: { x: number; y: number } | null): Promise<void> {
  await until(what, async () => (await markProbe(page, selector, imageWidth, at)).hit, 15_000).catch(async (error: unknown) => {
    await page.screenshot({ path: path.join(OUT_DIR, 'refresh-debug.png') }).catch(() => undefined);
    throw new Error(`${(error as Error).message}: ${JSON.stringify(await markProbe(page, selector, imageWidth, at))}`);
  });
}

interface Rect { id: string; type: 'rect'; box: { x: number; y: number; w: number; h: number } }
interface Step { id: string; type: 'step'; at: { x: number; y: number }; size: number }

const rectsOf = (layer: EditLayer | null): Rect[] => (layer?.items ?? []).filter((i): i is Rect & EditLayer['items'][number] => i.type === 'rect');
const stepsOf = (layer: EditLayer | null): Step[] => (layer?.items ?? []).filter((i): i is Step & EditLayer['items'][number] => i.type === 'step');

/** Every mark of `before` is on `after` at `map` of its place (rectangles and steps; ids stay). */
function expectProjected(before: EditLayer, after: EditLayer, map: (p: { x: number; y: number }) => { x: number; y: number }, lengthScale: number): void {
  expect(after.items.map((i) => i.id)).toEqual(before.items.map((i) => i.id));
  for (const was of rectsOf(before)) {
    const now = rectsOf(after).find((r) => r.id === was.id)!;
    const corner = map({ x: was.box.x, y: was.box.y });
    expect(now.box.x).toBeCloseTo(corner.x, 0);
    expect(now.box.y).toBeCloseTo(corner.y, 0);
    expect(now.box.w).toBeCloseTo(was.box.w * lengthScale, 0);
    expect(now.box.h).toBeCloseTo(was.box.h * lengthScale, 0);
  }
  for (const was of stepsOf(before)) {
    const now = stepsOf(after).find((s) => s.id === was.id)!;
    const centre = map(was.at);
    expect(now.at.x).toBeCloseTo(centre.x, 0);
    expect(now.at.y).toBeCloseTo(centre.y, 0);
    expect(now.size).toBeCloseTo(was.size * lengthScale, 0);
  }
}

async function typeAtEnd(page: Page, text: string): Promise<void> {
  await caretToEnd(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type(text);
}

async function activeLabel(page: Page): Promise<string | null> {
  return page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null);
}

// ---------------------------------------------------------------------------------------------

describe.each(MOTIONS)('screenshot swap, prefers-reduced-motion: %s', (motion: Motion) => {
  const opened: Page[] = [];
  /** A page with this describe's motion preference; closed after the test even when it failed. */
  const openPage = async (): Promise<Page> => {
    const page = await newFlowPage(e2e, { motion });
    opened.push(page);
    // A failed test leaves a still of what the page showed (test/out/refresh-fail-<motion>-<n>.png).
    onTestFailed(async () => {
      await page.screenshot({ path: path.join(OUT_DIR, `refresh-fail-${motion}-${opened.length}.png`) }).catch(() => undefined);
    });
    return page;
  };
  afterEach(async () => {
    for (const page of opened.splice(0)) await page.context().close().catch(() => undefined);
  });

  beforeAll(async () => {
    e2e = await startE2E();
    // The sample has no marks: put a rectangle and a step number on the billing screenshot first.
    const page = await newFlowPage(e2e, { motion });
    try {
      await openDoc(e2e, page, DOC3);
      expect(await e2e.getEdit(DOC3, IMAGE)).toBeNull();
      await drawMarks(page);
    } finally {
      await page.context().close();
    }
    baseline = { markdown: (await e2e.getDoc(DOC3)).markdown, layer: (await e2e.getEdit(DOC3, IMAGE))! };
  });
  afterAll(async () => {
    await e2e?.close();
  });
  // Every test starts from the same document: a failure in one never leaves the next on a swapped image.
  beforeEach(async () => {
    const doc = await e2e.getDoc(DOC3);
    if (doc.markdown !== baseline.markdown) {
      const res = await fetch(`${e2e.baseUrl}/api/docs/${DOC3}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'If-Match': etagForRev(doc.rev) },
        body: JSON.stringify({ markdown: baseline.markdown }),
      });
      expect(res.ok, 'reset the markdown').toBe(true);
    }
    if (JSON.stringify(await e2e.getEdit(DOC3, IMAGE)) !== JSON.stringify(baseline.layer)) {
      const res = await fetch(`${e2e.baseUrl}/api/docs/${DOC3}/edits/${IMAGE}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(baseline.layer),
      });
      expect(res.ok, 'reset the layer').toBe(true);
    }
  });

  it('same shape: Replace is available at once; the new image, the scaled marks and the version are stored; Undo brings the old ones back', async () => {
    const page = await openPage();
    const before = { markdown: (await e2e.getDoc(DOC3)).markdown, layer: (await e2e.getEdit(DOC3, IMAGE))! };
    expect(before.layer.items).toHaveLength(2);
    const file = SAME_SHAPE();
    const requests: string[] = [];
    page.on('request', (r) => {
      if (r.method() !== 'GET') requests.push(`${r.method()} ${new URL(r.url()).pathname}`);
    });

    await openDoc(e2e, page, DOC3);
    await (await nearImage(docImage(page, IMAGE))).locator('canvas').waitFor();
    requests.length = 0; // only what the swap itself sends counts
    const dialog = await openSwap(page, IMAGE, file);
    await previewReady(dialog, 'previewing');

    // The shape did not change: nothing to confirm, no placement choice, no caution.
    expect(await replaceButton(dialog).isEnabled()).toBe(true);
    expect(await dialog.getByRole('radiogroup', { name: 'Placement' }).count()).toBe(0);
    expect(await dialog.getByText('different shape').count()).toBe(0);
    // Nothing but the upload has gone to the server so far.
    expect(requests.filter((r) => !r.startsWith('POST /api/docs/' + DOC3 + '/images'))).toEqual([]);

    // The preview draws the marks on both pictures: on the new one at half the old coordinates.
    const rect = rectsOf(before.layer)[0]!;
    const topMiddle = { x: rect.box.x + rect.box.w / 2, y: rect.box.y };
    const halved = { x: topMiddle.x * 0.5, y: topMiddle.y * 0.5 };
    await expectMark(page, 'a mark on the new preview at half the old place', '.swap-layer[data-layer="new"] canvas', 1280, halved);
    await expectMark(page, 'the mark on the old preview', '.swap-layer[data-layer="old"] canvas', OLD_W, topMiddle);

    await replaceButton(dialog).click();
    await dialog.waitFor({ state: 'detached' });
    await swapBanner(page).waitFor();

    // Server: the markdown points at the new original, the marks were carried at half size, and a version says so.
    const after = await waitForMarkdown(e2e, DOC3, (md) => md.includes(`./images/${file.stored}`));
    expect(after).not.toContain(`./images/${IMAGE}`);
    expect(after).toBe(before.markdown.replace(`./images/${IMAGE}`, `./images/${file.stored}`));
    const carried = await e2e.getEdit(DOC3, file.stored);
    expect(carried?.source).toMatchObject({ width: 1280, height: 720 });
    expectProjected(before.layer, carried!, (p) => ({ x: p.x * 0.5, y: p.y * 0.5 }), 0.5);
    const [latest] = await versions();
    expect(latest).toMatchObject({ kind: 'manual', label: 'Replaced screenshot' });
    expect(latest!.stats?.replace).toMatchObject({ from: IMAGE, to: file.stored, edits: 2 });
    // The old original and its layer were not touched.
    expect(await e2e.getEdit(DOC3, IMAGE)).toEqual(before.layer);

    // Page: the document shows the new image with the marks on it (a composite canvas), not the old one.
    await (await nearImage(docImage(page, file.stored))).locator('canvas').waitFor();
    expect(await docImage(page, IMAGE).count()).toBe(0);
    await poll(() =>
        page.evaluate((name) => {
          const c = document.querySelector<HTMLCanvasElement>(`.image-view[data-image-name="${name}"] canvas`);
          return c ? c.width / c.height : 0;
        }, file.stored),
      )
      .toBeCloseTo(16 / 9, 2);
    // (An annotated image that shares its paragraph with text is drawn small in the document, so look anywhere on it.)
    await expectMark(page, 'marks on the swapped image in the document', `.image-view[data-image-name="${file.stored}"] canvas`, 1280, null);

    // Typing after the swap saves on the new revision (no conflict).
    await typeAtEnd(page, 'after the swap');
    await waitForMarkdown(e2e, DOC3, (md) => md.includes('after the swap'));
    expect(await page.getByRole('alert').filter({ hasText: 'changed in another tab' }).count()).toBe(0);

    // Undo: the old image and its marks come back.
    await swapBanner(page).getByRole('button', { name: 'Undo' }).click();
    await swapBanner(page).waitFor({ state: 'detached' });
    await waitForMarkdown(e2e, DOC3, (md) => md === before.markdown);
    expect(await e2e.getEdit(DOC3, IMAGE)).toEqual(before.layer);
    await (await nearImage(docImage(page, IMAGE))).locator('canvas').waitFor();
    expect(await docImage(page, file.stored).count()).toBe(0);
    expect(pageErrors(page)).toEqual([]);
  });

  it('History restore brings back the image and the marks, and the timeline names the swap', async () => {
    const page = await openPage();
    const before = { markdown: (await e2e.getDoc(DOC3)).markdown, layer: (await e2e.getEdit(DOC3, IMAGE))! };
    const file = pngFile(1280, 720, '#e5a023');

    await openDoc(e2e, page, DOC3);
    const dialog = await openSwap(page, IMAGE, file);
    await previewReady(dialog, 'previewing');
    await replaceButton(dialog).click();
    await dialog.waitFor({ state: 'detached' });
    await waitForMarkdown(e2e, DOC3, (md) => md.includes(`./images/${file.stored}`));
    await (await nearImage(docImage(page, file.stored))).locator('canvas').waitFor();

    // The version taken just before the swap (it still shows the old image) is the one to restore.
    const list = await versions();
    expect(list[0]).toMatchObject({ label: 'Replaced screenshot' });
    let restorable: VersionSummary | undefined;
    for (const v of list.slice(1, 8)) {
      if ((await versionDetail(v.id)).markdown === before.markdown) {
        restorable = v;
        break;
      }
    }
    expect(restorable, 'a version holding the document as it was before the swap').toBeDefined();

    await page.getByRole('button', { name: 'History' }).click();
    const drawer = page.getByRole('dialog', { name: 'Version history' });
    await poll(() => drawer.getByRole('list', { name: 'Versions' }).getByText('Replaced screenshot').count()).toBeGreaterThan(0);
    await drawer.locator(`[data-version-id="${restorable!.id}"]`).click();
    await drawer.getByRole('button', { name: 'Restore this version' }).click();
    await drawer.waitFor({ state: 'detached' });

    await waitForMarkdown(e2e, DOC3, (md) => md === before.markdown);
    expect(await e2e.getEdit(DOC3, IMAGE)).toEqual(before.layer);
    await (await nearImage(docImage(page, IMAGE))).locator('canvas').waitFor();
    expect(await docImage(page, file.stored).count()).toBe(0);
    await page.getByRole('alert').filter({ hasText: 'Restored the version' }).waitFor();
    expect(pageErrors(page)).toEqual([]);
  });

  it('a different shape needs an explicit confirmation, lists the marks outside, and places the marks by the chosen placement', async () => {
    const page = await openPage();
    // One more mark hugging the top-left corner: Fill pushes it outside the new picture, Fit does not.
    const base = (await e2e.getEdit(DOC3, IMAGE))!;
    const corner = { ...rectsOf(base)[0]!, id: 'corner-mark', box: { x: 5, y: 5, w: 40, h: 40 } };
    const withCorner: EditLayer = { ...base, items: [...base.items, corner] };
    const put = await fetch(`${e2e.baseUrl}/api/docs/${DOC3}/edits/${IMAGE}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(withCorner),
    });
    expect(put.ok).toBe(true);
    const before = { markdown: (await e2e.getDoc(DOC3)).markdown, layer: (await e2e.getEdit(DOC3, IMAGE))! };
    expect(before.layer.items).toHaveLength(3);
    const file = SQUARE();

    await openDoc(e2e, page, DOC3);
    const dialog = await openSwap(page, IMAGE, file);
    await previewReady(dialog, 'confirming');

    // The caution is shown and Replace waits.
    await dialog.getByText('The new screenshot has a different shape. Check where the marks landed.').waitFor();
    const placements = dialog.getByRole('radiogroup', { name: 'Placement' });
    for (const name of ['Stretch', 'Fit', 'Fill']) expect(await placements.getByRole('radio', { name }).count()).toBe(1);
    expect(await placements.getByRole('radio', { name: 'Fit' }).isChecked()).toBe(true); // Fit is the default for a new shape
    expect(await replaceButton(dialog).isDisabled()).toBe(true);

    // "Looks right" confirms; clearing it asks again.
    await dialog.getByRole('checkbox', { name: 'Looks right' }).check();
    await poll(() => replaceButton(dialog).isEnabled()).toBe(true);
    await dialog.getByRole('checkbox', { name: 'Looks right' }).uncheck();
    await poll(() => replaceButton(dialog).isDisabled()).toBe(true);

    // Picking a placement confirms too; Fill pushes the corner mark outside and the dialog counts it.
    await placements.getByRole('radio', { name: 'Fill' }).click();
    await poll(() => replaceButton(dialog).isEnabled()).toBe(true);
    await dialog.getByText(/\d+ marks? falls? outside the new screenshot\./).waitFor();
    expect(await dialog.getByText(/\d+ marks? falls? outside the new screenshot\./).innerText()).toMatch(/^[1-9]\d* marks? falls? outside/);

    // Fit keeps every mark inside: the count goes away.
    await placements.getByRole('radio', { name: 'Fit' }).click();
    await poll(() => dialog.getByText(/falls? outside the new screenshot/).count()).toBe(0);
    await replaceButton(dialog).click();
    await dialog.waitFor({ state: 'detached' });
    await swapBanner(page).waitFor();

    // Fit: one uniform scale, centred. 1000 / 2560 = 0.390625, and the picture is 562.5 px tall in 1000.
    const s = Math.min(1000 / OLD_W, 1000 / OLD_H);
    const offsetY = (1000 - OLD_H * s) / 2;
    await waitForMarkdown(e2e, DOC3, (md) => md.includes(`./images/${file.stored}`));
    const carried = (await e2e.getEdit(DOC3, file.stored))!;
    expect(carried.source).toMatchObject({ width: 1000, height: 1000 });
    expectProjected(before.layer, carried, (p) => ({ x: p.x * s, y: p.y * s + offsetY }), s);

    await swapBanner(page).getByRole('button', { name: 'Undo' }).click();
    await swapBanner(page).waitFor({ state: 'detached' });
    await waitForMarkdown(e2e, DOC3, (md) => md === before.markdown);
    expect(await e2e.getEdit(DOC3, IMAGE)).toEqual(before.layer);
    expect(pageErrors(page)).toEqual([]);
  });

  it('Cancel and Escape send nothing: markdown, layer bytes and original bytes stay identical, and focus returns to Swap image', async () => {
    const page = await openPage();
    const doc = await e2e.getDoc(DOC3);
    const layer = await layerText();
    const bytes = await originalSha();
    const count = (await versions()).length;
    expect(layer).not.toBeNull();
    const writes: string[] = [];
    await page.route(/\/api\//, (route) => {
      const r = route.request();
      if (r.method() !== 'GET') writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
      return route.continue();
    });

    await openDoc(e2e, page, DOC3);
    writes.length = 0; // the open itself may write (a save badge); only what the swap sends counts
    for (const close of ['Cancel', 'Escape'] as const) {
      const dialog = await openSwap(page, IMAGE, SAME_SHAPE());
      await previewReady(dialog, 'previewing');
      expect(await dialog.getByText(/stored with this document, unused/).count()).toBe(1); // the dialog says what Cancel leaves behind
      if (close === 'Cancel') await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      else await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      await poll(() => activeLabel(page)).toMatch(/^Swap image/);
    }

    // The only request the swap made was the upload of the picked file (twice: the same bytes, the same file).
    expect(writes.filter((w) => !w.startsWith(`POST /api/docs/${DOC3}/images`))).toEqual([]);
    expect(writes.some((w) => w.includes('/replace'))).toBe(false);
    expect(await swapBanner(page).count()).toBe(0);
    const now = await e2e.getDoc(DOC3);
    expect(now.markdown).toBe(doc.markdown);
    expect(now.rev).toBe(doc.rev);
    expect(await layerText()).toBe(layer);
    expect(await originalSha()).toBe(bytes);
    expect(await versions()).toHaveLength(count);
    expect(await docImage(page, IMAGE).count()).toBe(1);
    expect(pageErrors(page)).toEqual([]);
  });

  it('the preview toggle (button and the o key) crossfades with opacity only under no-preference, and instantly under reduce', async () => {
    const page = await openPage();
    await openDoc(e2e, page, DOC3);
    const dialog = await openSwap(page, IMAGE, SAME_SHAPE());
    await previewReady(dialog, 'previewing');
    // Let the dialog's own entrance finish: the toggle is measured on its own.
    await poll(() => runningNow(page).then((a) => a.length)).toBe(0);

    const stage = dialog.locator('.swap-stage');
    const stageBox = await stage.boundingBox();
    const pressed = async (which: 'Old' | 'New') => (await viewButton(dialog, which).getAttribute('aria-pressed')) === 'true';
    expect(await pressed('New')).toBe(true);
    expect(await pressed('Old')).toBe(false);
    const layerOn = (which: 'old' | 'new') => dialog.locator(`.swap-layer[data-layer="${which}"]`).getAttribute('data-on');
    expect(await layerOn('new')).toBe('true');

    // Switch with the button and look at the animations in the very next frame.
    const switched = await page.evaluate(async () => {
      const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] .swap-toggle button'));
      buttons.find((b) => b.textContent === 'Old')!.click();
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      return document.getAnimations().map((a) => {
        const effect = a.effect as KeyframeEffect | null;
        const named = a as Animation & { transitionProperty?: string };
        const target = effect?.target instanceof Element ? effect.target : null;
        return {
          kind: a.constructor.name,
          inStage: target?.closest('.swap-stage') !== null && target !== null,
          property: named.transitionProperty ?? null,
          duration: Number(effect?.getComputedTiming().duration ?? -1),
          easing: effect?.getTiming().easing ?? '',
          state: a.playState,
          properties: effect ? effect.getKeyframes().flatMap((k) => Object.keys(k).filter((p) => !['offset', 'computedOffset', 'easing', 'composite'].includes(p))) : [],
        };
      });
    });
    await poll(() => pressed('Old')).toBe(true);
    expect(await pressed('New')).toBe(false);

    if (motion === 'reduce') {
      expect(switched, 'no animation at all while switching under reduce').toEqual([]);
      expect(await runningNow(page)).toEqual([]);
    } else {
      // The picture frame holds the crossfade: both layers fade (one in, one out). Button hover colours are separate.
      const fades = switched.filter((a) => a.inStage);
      expect(fades.length).toBe(2);
      for (const a of fades) {
        expect(a.kind).toBe('CSSTransition');
        expect(a.property).toBe('opacity');
        expect([...new Set(a.properties)]).toEqual(['opacity']);
        expect(a.duration).toBe(240);
        expect(a.easing).toBe('cubic-bezier(0.2, 0.75, 0.22, 1)');
      }
    }

    // Both pictures were cross-faded in one frame: the old one ends opaque, the new one transparent.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))).then(() => undefined));
    expect(await layerOn('old')).toBe('true');
    expect(await layerOn('new')).toBe('false');
    expect(await dialog.locator('.swap-layer[data-layer="old"]').evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
    expect(await dialog.locator('.swap-layer[data-layer="new"]').evaluate((el) => getComputedStyle(el).opacity)).toBe('0');

    // The key "o" switches back; the frame never moves, so the marks keep their place.
    await page.keyboard.press('o');
    await poll(() => pressed('New')).toBe(true);
    expect(await pressed('Old')).toBe(false);
    if (motion === 'reduce') expect(await runningNow(page)).toEqual([]);
    await page.keyboard.press('o');
    await poll(() => pressed('Old')).toBe(true);
    expect(await stage.boundingBox()).toEqual(stageBox);

    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    expect(pageErrors(page)).toEqual([]);
  });
});

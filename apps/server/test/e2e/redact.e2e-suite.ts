/**
 * Smart redaction in a real browser (phase 6 done-when): on sample 03's billing screen, "Suggest
 * redactions" (REAL local OCR: tesseract.js, no fake) finds the IBAN, the PAN and the ERP webhook
 * key; "Mask all" turns every suggestion into an opaque mask item in ONE undo step, saved on the server.
 * Then the new tools by hotkey: N places auto-numbered steps, S drags a spotlight.
 */
import { AI_HEADER, type Box, type EditLayer, type RedactionResponse } from '@snapdoc/contracts';
import type { Locator, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DOC3, editor, nearImage, openDoc, startE2E, type E2E } from './harness.js';

const IMAGE = 'billing-redaction-screen.png';

/** Where the three targets sit on the 2560x1440 original (the text itself, measured in S4). */
const TARGETS: Record<'iban' | 'tax_id' | 'secret', Box> = {
  iban: { x: 576, y: 425, w: 403, h: 19 },
  tax_id: { x: 574, y: 652, w: 150, h: 40 },
  secret: { x: 575, y: 1021, w: 355, h: 22 },
};

let e2e: E2E;
beforeAll(async () => {
  e2e = await startE2E();
});
afterAll(async () => {
  await e2e?.close();
});

/** Share of `inner` covered by `outer`. */
function coverage(outer: Box, inner: Box): number {
  const w = Math.max(0, Math.min(outer.x + outer.w, inner.x + inner.w) - Math.max(outer.x, inner.x));
  const h = Math.max(0, Math.min(outer.y + outer.h, inner.y + inner.h) - Math.max(outer.y, inner.y));
  return (w * h) / (inner.w * inner.h);
}

async function poll<T>(what: string, read: () => Promise<T>, ok: (value: T) => boolean, timeout = 15_000): Promise<T> {
  const deadline = Date.now() + timeout;
  let value = await read();
  while (!ok(value)) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}; last value: ${JSON.stringify(value).slice(0, 400)}`);
    await new Promise((r) => setTimeout(r, 200));
    value = await read();
  }
  return value;
}

const docImage = (page: Page) => editor(page).locator(`.image-view[data-image-name="${IMAGE}"]`).first();

async function openImageEditor(page: Page): Promise<Locator> {
  // The screenshot is far below the fold: it is drawn (and clickable) only once scrolled near.
  await (await nearImage(docImage(page))).locator('[role="button"]').first().click();
  const dialog = page.getByRole('dialog', { name: /Edit image/ });
  await dialog.locator('.konvajs-content canvas').first().waitFor({ timeout: 30_000 });
  await dialog.getByRole('button', { name: /^Blur/ }).first().waitFor();
  let previous = '';
  for (let stable = 0; stable < 2;) {
    const key = JSON.stringify(await dialog.locator('.konvajs-content').first().boundingBox());
    stable = key === previous ? stable + 1 : 0;
    previous = key;
    await new Promise((r) => setTimeout(r, 50));
  }
  return dialog;
}

const layer = () => e2e.getEdit(DOC3, IMAGE);
const itemsOf = (l: EditLayer | null, type: string) => (l?.items ?? []).filter((i) => i.type === type);

describe('Suggest redactions on sample 03 (real OCR)', () => {
  it('finds 3/3 targets, Mask all saves one mask per suggestion as one undo step', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC3);
    const dialog = await openImageEditor(page);

    const started = Date.now();
    await dialog.getByRole('button', { name: 'Suggest redactions' }).click();
    const list = dialog.getByRole('list', { name: 'Suggested redactions' });
    await list.waitFor({ timeout: 90_000 });
    const ocrSeconds = (Date.now() - started) / 1000;
    const kinds = await list.locator('li').evaluateAll((els) => els.map((el) => el.getAttribute('data-kind')));
    console.log(`[redact] ${kinds.length} suggestions in ${ocrSeconds.toFixed(1)} s: ${kinds.join(', ')}`);
    for (const k of ['iban', 'tax_id', 'secret']) expect(kinds, `suggestion kinds include ${k}`).toContain(k);

    // The page shows what the server computed (served from its cache now), and every target is covered.
    const res = await fetch(`${e2e.baseUrl}/api/docs/${DOC3}/images/${IMAGE}/redactions`, { method: 'POST', headers: { [AI_HEADER]: '1' } });
    const body = (await res.json()) as RedactionResponse;
    expect(body.suggestions.length).toBe(kinds.length);
    const found = Object.entries(TARGETS).filter(([kind, target]) =>
      body.suggestions.some((s) => s.kind === kind && coverage(s.box, target) >= 0.95),
    );
    console.log(`[redact] targets covered: ${found.length}/3 (${found.map(([k]) => k).join(', ')})`);
    expect(found.length).toBe(3);
    expect(itemsOf(await layer(), 'mask')).toHaveLength(0); // nothing drawn before the user accepts

    // Mask all -> one mask per suggestion on the server, covering each target.
    await dialog.getByRole('button', { name: /^Mask all \d+$/ }).click();
    const saved = await poll('masks saved', layer, (l) => itemsOf(l, 'mask').length === kinds.length);
    for (const [kind, target] of Object.entries(TARGETS)) {
      expect(itemsOf(saved, 'mask').some((b) => coverage((b as unknown as { box: Box }).box, target) >= 0.95), `${kind} masked`).toBe(true);
    }
    await dialog.getByText(`All ${kinds.length} suggestions handled.`).waitFor();

    // One undo step removes every accepted mask; redo brings them back.
    await page.keyboard.press('Control+z');
    await poll('undo removes all masks', layer, (l) => itemsOf(l, 'mask').length === 0);
    await expect.poll(() => list.locator('li').count(), { message: 'undo shows the suggestions again' }).toBe(kinds.length);
    await page.keyboard.press('Control+Shift+z');
    await poll('redo restores the masks', layer, (l) => itemsOf(l, 'mask').length === kinds.length);
    await dialog.getByText(`All ${kinds.length} suggestions handled.`).waitFor();

    await dialog.getByRole('button', { name: 'Done' }).click();
    await dialog.waitFor({ state: 'detached' });
    await page.context().close();
  });
});

describe('new tools by hotkey', () => {
  it('N places steps 1, 2 (auto-numbered), S drags a spotlight; both saved', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC3);
    const dialog = await openImageEditor(page);
    const box = (await dialog.locator('.konvajs-content').first().boundingBox())!;
    const at = (fx: number, fy: number) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });

    for (const [fx, fy] of [[0.3, 0.3], [0.45, 0.3]] as const) {
      await page.keyboard.press('n');
      await expect.poll(() => dialog.getByRole('button', { name: 'Step number (N)' }).getAttribute('aria-pressed')).toBe('true');
      const p = at(fx, fy);
      await page.mouse.click(p.x, p.y);
    }
    await page.keyboard.press('s');
    const a = at(0.55, 0.55);
    const b = at(0.7, 0.65);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 6 });
    await page.mouse.up();

    const saved = await poll('steps and spotlight saved', layer, (l) => itemsOf(l, 'step').length === 2 && itemsOf(l, 'spotlight').length === 1);
    expect(itemsOf(saved, 'step').map((s) => (s as unknown as { n: number }).n)).toEqual([1, 2]);
    await dialog.getByRole('button', { name: 'Done' }).click();
    await dialog.waitFor({ state: 'detached' });
    await page.context().close();
  });
});

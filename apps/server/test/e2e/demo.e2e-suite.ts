/**
 * The 2-minute demo script (plans/ambitious-plan.md section 9) end to end, in a real browser on
 * the built app, with no workaround: phase 7's done-when. One scenario on sample 03, in the
 * script's order; the server is the source of truth for every assertion.
 *
 * 0:00 type `## ` and a list, insert a table from the slash menu, see the outline, paste a screenshot
 * 0:20 billing screenshot: Suggest redactions (real local OCR), Mask all, step callouts with N,
 *      an arrow with A, crop, undo, redo
 * 0:50 reload, reopen the image: reset the crop, move a callout
 * 1:05 export, keep typing while the job runs, download: text as of export time, bookmarks,
 *      "Page X of Y" footers, selectable text, the redacted screenshot flattened
 * 1:40 history: the edits and the export on one timeline, a diff, restore the pre-redaction
 *      version, Undo
 * Not here: 1:25 `npm run test:load` (its own verify suite, `load`) and 1:52 the tool file on
 * screen (`extend` proves "a new tool is one file").
 */
import type { Box, EditLayer, VersionSummary } from '@snapdoc/contracts';
import type { Locator, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkPageFooters, inspectPdf, pdfOutline } from '../pdf/check.js';
import { caretToEnd, DOC3, editor, makePng, nearImage, openDoc, saved, startE2E, waitForMarkdown, type E2E } from './harness.js';

const IMAGE = 'billing-redaction-screen.png';
const HEADING = 'Rollout notes';
const BEFORE = 'BEFOREEXPORTMARK';
const AFTER = 'AFTEREXPORTMARK';

let e2e: E2E;
beforeAll(async () => {
  e2e = await startE2E();
});
afterAll(async () => {
  await e2e?.close();
});

type Pt = { x: number; y: number };
const layer = () => e2e.getEdit(DOC3, IMAGE);
const itemsOf = (l: EditLayer | null, type: string) => (l?.items ?? []).filter((i) => i.type === type);

async function poll<T>(what: string, read: () => Promise<T>, ok: (value: T) => boolean, timeout = 20_000): Promise<T> {
  const deadline = Date.now() + timeout;
  let value = await read();
  while (!ok(value)) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}; last value: ${JSON.stringify(value).slice(0, 400)}`);
    await new Promise((r) => setTimeout(r, 200));
    value = await read();
  }
  return value;
}

async function versions(): Promise<VersionSummary[]> {
  return (await (await fetch(`${e2e.baseUrl}/api/docs/${DOC3}/versions`)).json()) as VersionSummary[];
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

async function closeEditor(dialog: Locator): Promise<void> {
  await dialog.getByRole('button', { name: 'Done' }).click();
  await dialog.waitFor({ state: 'detached' });
}

async function drag(page: Page, from: Pt, to: Pt): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
}

/**
 * Screen point of a native image coordinate, for the uncropped 2560x1440 image at fit zoom: the
 * stage fills the workspace and centres the image inside a 48 px margin (apps/web/src/annotate/view.ts).
 */
async function screenOf(dialog: Locator, native: Pt): Promise<Pt> {
  const box = (await dialog.locator('.konvajs-content').first().boundingBox())!;
  const pad = 48;
  const scale = Math.min((box.width - pad * 2) / 2560, (box.height - pad * 2) / 1440, 1);
  const origin = { x: (box.width - 2560 * scale) / 2, y: (box.height - 1440 * scale) / 2 };
  return { x: box.x + origin.x + native.x * scale, y: box.y + origin.y + native.y * scale };
}

/** Paste an image file the way a browser delivers a screenshot from the clipboard. */
async function pasteImage(page: Page, png: Buffer): Promise<void> {
  await page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'pasted-shot.png', { type: 'image/png' }));
    document.querySelector('.ProseMirror')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, png.toString('base64'));
}

describe('demo script (section 9)', () => {
  it('runs end to end without a workaround', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC3);
    const outline = page.getByTestId('outline');
    await outline.getByRole('button', { name: 'Redaction Sign-Off' }).waitFor();

    // 0:00 Markdown as you type, a table from the slash menu, a pasted screenshot.
    // The sample ends with a task list: Enter twice leaves it.
    await caretToEnd(page);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type(`## ${HEADING}`, { delay: 15 });
    await editor(page).locator('h2', { hasText: HEADING }).waitFor();
    await outline.getByRole('button', { name: HEADING }).waitFor(); // the outline follows the document
    await page.keyboard.press('Enter');
    await page.keyboard.type('- Redact the billing screen', { delay: 10 });
    await page.keyboard.press('Enter');
    await page.keyboard.type('Number the steps', { delay: 10 });
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter'); // leave the list
    await page.keyboard.type('Screenshot of the new flow:', { delay: 10 });
    await page.keyboard.press('Enter');
    await pasteImage(page, makePng(640, 360, '#4c5d44'));
    const pasted = await waitForMarkdown(e2e, DOC3, (m) => /!\[[^\]]*\]\([^)]*images\/[^)]+\.png\)/.test(m.slice(m.indexOf(HEADING))));
    const pastedName = /images\/([^)/]+\.png)\)/.exec(pasted.slice(pasted.indexOf(HEADING)))![1]!;
    await editor(page).locator(`.image-view[data-image-name="${pastedName}"] img`).waitFor();
    // The table goes between the list and the screenshot: an empty paragraph after the list.
    await editor(page).getByText('Screenshot of the new flow:').click();
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.type('/', { delay: 30 });
    const menu = page.getByTestId('slash-menu');
    await menu.waitFor();
    await page.keyboard.type('tab', { delay: 30 });
    await expect.poll(() => menu.locator('[role="option"]').allInnerTexts()).toEqual([expect.stringContaining('Table')]);
    await page.keyboard.press('Enter');
    await menu.waitFor({ state: 'detached' });
    await page.keyboard.type('Step', { delay: 10 });
    await page.keyboard.press('Tab');
    await page.keyboard.type('Owner', { delay: 10 });
    const md = await waitForMarkdown(e2e, DOC3, (m) => m.includes(`## ${HEADING}`) && /\| Step +\| Owner +\|/.test(m));
    expect(md).toMatch(/- Redact the billing screen\n- Number the steps\n/);
    expect(md).not.toContain('/tab');
    expect(md.indexOf('| Step')).toBeLessThan(md.indexOf(pastedName));

    // 0:20 The billing screenshot: Suggest redactions, Mask all, steps, an arrow, crop, undo, redo.
    let dialog = await openImageEditor(page);
    await dialog.getByRole('button', { name: 'Suggest redactions' }).click();
    const list = dialog.getByRole('list', { name: 'Suggested redactions' });
    await list.waitFor({ timeout: 90_000 });
    const kinds = await list.locator('li').evaluateAll((els) => els.map((el) => el.getAttribute('data-kind')));
    for (const k of ['iban', 'tax_id', 'secret']) expect(kinds, `suggestion kinds include ${k}`).toContain(k);
    await dialog.getByRole('button', { name: /^Mask all \d+$/ }).click();
    await poll('masks saved', layer, (l) => itemsOf(l, 'mask').length === kinds.length);

    const step1 = await screenOf(dialog, { x: 1700, y: 300 });
    const step2 = await screenOf(dialog, { x: 1700, y: 700 });
    for (const p of [step1, step2]) {
      await page.keyboard.press('n');
      await page.mouse.click(p.x, p.y);
    }
    await page.keyboard.press('a');
    await drag(page, await screenOf(dialog, { x: 1500, y: 1000 }), await screenOf(dialog, { x: 1000, y: 1035 }));
    await poll('steps and arrow saved', layer, (l) => itemsOf(l, 'step').length === 2 && itemsOf(l, 'arrow').length === 1);

    // Crop to the invoices card: C, pull the top-left handle in, Enter applies.
    await page.keyboard.press('c');
    await dialog.getByRole('toolbar', { name: 'Crop' }).waitFor();
    await drag(page, await screenOf(dialog, { x: 0, y: 0 }), await screenOf(dialog, { x: 420, y: 240 }));
    await dialog.getByRole('toolbar', { name: 'Crop' }).getByRole('button', { name: 'Apply' }).click();
    const cropped = await poll('crop saved', layer, (l) => l?.crop != null);
    expect(cropped!.crop!.x).toBeGreaterThan(200);
    await page.keyboard.press('Control+z');
    await poll('undo removes the crop', layer, (l) => l?.crop == null);
    await page.keyboard.press('Control+Shift+z');
    await poll('redo brings the crop back', layer, (l) => l?.crop != null);
    await closeEditor(dialog);

    // 0:50 Reload: everything is still there. Reset the crop, move a callout.
    await page.reload();
    await editor(page).waitFor({ state: 'visible' });
    await (await nearImage(docImage(page))).locator('canvas').waitFor(); // after a reload nothing is drawn until scrolled near
    dialog = await openImageEditor(page);
    await page.keyboard.press('c');
    const cropBar = dialog.getByRole('toolbar', { name: 'Crop' });
    await cropBar.getByRole('button', { name: 'Reset crop' }).click();
    await poll('crop reset', layer, (l) => l?.crop == null);
    if (await cropBar.isVisible()) await cropBar.getByRole('button', { name: 'Cancel' }).click();
    await page.keyboard.press('v');
    const before = itemsOf(await layer(), 'step').find((s) => (s as unknown as { n: number }).n === 1) as unknown as { id: string; at: Pt };
    const from = await screenOf(dialog, before.at);
    await drag(page, from, { x: from.x - 60, y: from.y + 40 });
    const moved = await poll('callout moved', layer, (l) => {
      const s = itemsOf(l, 'step').find((i) => i.id === before.id) as unknown as { at: Pt } | undefined;
      return !!s && s.at.x < before.at.x - 50;
    });
    expect(itemsOf(moved, 'mask')).toHaveLength(kinds.length);
    expect(itemsOf(moved, 'step')).toHaveLength(2);
    await closeEditor(dialog);

    // 1:05 Export, keep typing while it runs, download.
    await caretToEnd(page);
    await page.keyboard.press('Enter');
    await page.keyboard.type(BEFORE);
    await waitForMarkdown(e2e, DOC3, (m) => m.includes(BEFORE));
    await saved(page);
    await page.getByTestId('export-button').click();
    const row = page.locator('[data-testid="export-job"]').first();
    await row.waitFor({ state: 'attached' });
    await editor(page).focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type(AFTER);
    await editor(page).getByText(AFTER).waitFor();
    await expect.poll(() => row.getAttribute('data-state'), { timeout: 90_000 }).toBe('done');
    const href = (await row.getByTestId('export-download').getAttribute('href'))!;
    const res = await fetch(new URL(href, e2e.baseUrl));
    expect(res.status).toBe(200);
    const pdf = Buffer.from(await res.arrayBuffer());
    const pages = await inspectPdf(pdf);
    const text = pages.map((p) => p.text).join('').replace(/\s+/g, '');
    expect(text).toContain(BEFORE);
    expect(text).not.toContain(AFTER);
    expect(text).toContain(HEADING.replace(/\s+/g, ''));
    checkPageFooters(pages);
    const bookmarks = await pdfOutline(pdf);
    expect(bookmarks).toContain('0:Checkout Flow Visual Audit & Redaction Checklist');
    expect(bookmarks.some((b) => b.endsWith(`:${HEADING}`))).toBe(true);
    // The billing screenshot is embedded flattened (a PNG of the full original size, redactions burnt in).
    const billing = pages.flatMap((p) => p.figures).filter((f) => f.width === 2560 && f.height === 1440);
    expect(billing).toHaveLength(1);
    await waitForMarkdown(e2e, DOC3, (m) => m.includes(AFTER)); // typing during the export was not lost

    // 1:40 History: one timeline, a diff, restore the pre-redaction version, Undo.
    const timeline = await poll('the export on the timeline', versions, (list) => list.some((v) => v.kind === 'export'));
    const imported = timeline.find((v) => v.kind === 'import')!;
    expect(timeline.some((v) => v.label === 'image edit')).toBe(true);
    await page.getByRole('button', { name: 'History' }).click();
    const drawer = page.getByRole('dialog', { name: 'Version history' });
    await drawer.locator(`[data-version-id="${imported.id}"]`).click();
    const changes = drawer.getByRole('region', { name: 'Text changes' });
    await expect.poll(() => changes.locator('[data-op="del"]').allInnerTexts()).toContainEqual(expect.stringContaining(HEADING));
    await drawer.getByRole('button', { name: 'Restore this version' }).click();
    await drawer.waitFor({ state: 'detached' });
    await waitForMarkdown(e2e, DOC3, (m) => !m.includes(HEADING));
    await poll('redactions gone after restore', layer, (l) => itemsOf(l, 'mask').length === 0);
    await expect.poll(() => outline.getByRole('button', { name: HEADING }).count()).toBe(0);
    const banner = page.getByRole('alert').filter({ hasText: 'Restored the version' });
    await banner.getByRole('button', { name: 'Undo' }).click();
    await banner.waitFor({ state: 'detached' });
    await waitForMarkdown(e2e, DOC3, (m) => m.includes(HEADING) && m.includes(AFTER));
    const back = await poll('redactions back after Undo', layer, (l) => itemsOf(l, 'mask').length === kinds.length);
    expect(itemsOf(back, 'step')).toHaveLength(2);
    await outline.getByRole('button', { name: HEADING }).waitFor();

    // The outline jumps: clicking an entry scrolls its heading into view.
    await outline.getByRole('button', { name: 'Redaction Sign-Off' }).click();
    await expect.poll(async () => {
      const box: Box | null = await editor(page).locator('h3', { hasText: 'Redaction Sign-Off' }).evaluate((h) => {
        const r = h.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      });
      return box!.y >= 0 && box!.y < 400;
    }).toBe(true);
    await page.context().close();
  });
});

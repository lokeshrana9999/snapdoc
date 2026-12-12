/**
 * Version history in a real browser (phase 5 done-when): edit text and blur an image, change both
 * again, restore the earlier version from the History drawer, see text and blur come back, then
 * Undo returns to the later state. The server is the source of truth for every assertion; the
 * page must show the same thing.
 */
import type { EditLayer, VersionSummary } from '@snapdoc/contracts';
import type { Locator, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { caretToEnd, DOC3, editor, nearImage, openDoc, startE2E, waitForMarkdown, type E2E } from './harness.js';

const IMAGE = 'billing-redaction-screen.png';
const ALPHA = 'ALPHA history marker';
const BETA = 'BETA history marker';

let e2e: E2E;
beforeAll(async () => {
  e2e = await startE2E();
});
afterAll(async () => {
  await e2e?.close();
});

const blursOf = (layer: EditLayer | null) => (layer?.items ?? []).filter((i) => i.type === 'blur');

async function versions(): Promise<VersionSummary[]> {
  const res = await fetch(`${e2e.baseUrl}/api/docs/${DOC3}/versions`);
  return (await res.json()) as VersionSummary[];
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

/** The document image: a canvas when it has edits (composite), an <img> when plain. */
const docImage = (page: Page) => editor(page).locator(`.image-view[data-image-name="${IMAGE}"]`).first();

async function openImageEditor(page: Page): Promise<Locator> {
  // The screenshot is far below the fold: it is drawn (and clickable) only once scrolled near.
  await (await nearImage(docImage(page))).locator('[role="button"]').first().click();
  const dialog = page.getByRole('dialog', { name: /Edit image/ });
  await dialog.locator('.konvajs-content canvas').first().waitFor({ timeout: 30_000 });
  await dialog.getByRole('button', { name: /^Blur/ }).waitFor();
  // Let the stage layout settle: three equal reads of its box.
  let previous = '';
  for (let stable = 0; stable < 2;) {
    const box = await dialog.locator('.konvajs-content').first().boundingBox();
    const key = JSON.stringify(box);
    stable = key === previous ? stable + 1 : 0;
    previous = key;
    await new Promise((r) => setTimeout(r, 50));
  }
  return dialog;
}

async function stageMiddle(dialog: Locator): Promise<{ from: { x: number; y: number }; to: { x: number; y: number } }> {
  const box = (await dialog.locator('.konvajs-content').first().boundingBox())!;
  return {
    from: { x: box.x + box.width * 0.35, y: box.y + box.height * 0.35 },
    to: { x: box.x + box.width * 0.6, y: box.y + box.height * 0.6 },
  };
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
}

async function closeEditor(dialog: Locator): Promise<void> {
  await dialog.getByRole('button', { name: 'Done' }).click();
  await dialog.waitFor({ state: 'detached' });
}

async function typeAtEnd(page: Page, text: string): Promise<void> {
  await caretToEnd(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type(text);
}

describe('version history', () => {
  it('restores text and blur together from the drawer, and Undo returns to the later state', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC3);
    expect((await versions()).map((v) => v.kind)).toEqual(['import']);

    // 1. Edit text and blur the image. Closing the editor takes an auto-version of both.
    await typeAtEnd(page, ALPHA);
    await waitForMarkdown(e2e, DOC3, (md) => md.includes(ALPHA));
    let dialog = await openImageEditor(page);
    const { from, to } = await stageMiddle(dialog);
    await dialog.getByRole('button', { name: /^Blur/ }).click();
    await drag(page, from, to);
    await dialog.getByRole('button', { name: /^Delete/ }).waitFor(); // the new blur is selected
    await closeEditor(dialog);
    expect(blursOf(await e2e.getEdit(DOC3, IMAGE))).toHaveLength(1);
    const earlier = (await poll('the image-edit version', versions, (list) => list.some((v) => v.label === 'image edit')))
      .find((v) => v.label === 'image edit')!;
    expect(earlier).toMatchObject({ kind: 'auto', stats: { editedImages: 1 } });
    await docImage(page).locator('canvas').waitFor(); // the document shows the composite

    // 2. The later state: ALPHA replaced by BETA, blur deleted.
    await caretToEnd(page);
    for (let i = 0; i < ALPHA.length; i++) await page.keyboard.press('Backspace');
    await page.keyboard.type(BETA);
    await waitForMarkdown(e2e, DOC3, (md) => md.includes(BETA) && !md.includes(ALPHA));
    dialog = await openImageEditor(page);
    const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    await page.mouse.click(middle.x, middle.y); // select the blur
    await dialog.getByRole('button', { name: /^Delete/ }).click();
    await closeEditor(dialog);
    await poll('the blur to be deleted', () => e2e.getEdit(DOC3, IMAGE), (layer) => blursOf(layer).length === 0);
    await docImage(page).locator('img').waitFor();

    // 3. Open History, pick the earlier version: the diff and image summary say what comes back.
    await page.getByRole('button', { name: 'History' }).click();
    const drawer = page.getByRole('dialog', { name: 'Version history' });
    await drawer.locator(`[data-version-id="${earlier.id}"]`).click();
    const textChanges = drawer.getByRole('region', { name: 'Text changes' });
    await expect.poll(() => textChanges.locator('[data-op="add"]').allInnerTexts()).toContainEqual(expect.stringContaining(ALPHA));
    expect(await textChanges.locator('[data-op="del"]').allInnerTexts()).toContainEqual(expect.stringContaining(BETA));
    expect(await drawer.locator(`[data-image-change="${IMAGE}"]`).innerText()).toMatch(/brings back 1 item.*this version has 1 blur/);

    // The read-only preview draws the version's own layer: the image is a composite (data URL).
    await drawer.getByRole('tab', { name: 'Preview' }).click();
    const preview = drawer.frameLocator('iframe[title="Version preview"]');
    await expect.poll(() => preview.locator('body').innerText()).toContain(ALPHA);
    const src = await preview.locator(`img[alt]`).evaluateAll((imgs) => (imgs as HTMLImageElement[]).map((i) => i.src));
    expect(src.some((s) => s.startsWith('data:image/png'))).toBe(true);

    // 4. Restore: text and blur come back, on the server and on the page.
    await drawer.getByRole('button', { name: 'Restore this version' }).click();
    await drawer.waitFor({ state: 'detached' });
    await waitForMarkdown(e2e, DOC3, (md) => md.includes(ALPHA) && !md.includes(BETA));
    expect(blursOf(await e2e.getEdit(DOC3, IMAGE))).toHaveLength(1);
    await expect.poll(() => editor(page).innerText()).toContain(ALPHA);
    expect(await editor(page).innerText()).not.toContain(BETA);
    // The restore reloaded the editor: the screenshot is drawn again only once scrolled near.
    await (await nearImage(docImage(page))).locator('canvas').waitFor();
    const banner = page.getByRole('alert').filter({ hasText: 'Restored the version' });
    await banner.waitFor();
    expect((await versions())[0]).toMatchObject({ kind: 'restore', parentId: earlier.id });

    // Typing after a restore saves on the new revision (no conflict banner).
    await typeAtEnd(page, 'after restore');
    await waitForMarkdown(e2e, DOC3, (md) => md.includes('after restore') && md.includes(ALPHA));
    expect(await page.getByRole('alert').filter({ hasText: 'changed in another tab' }).count()).toBe(0);

    // 5. Undo: back to the state the restore replaced (with what was typed since saved as a version first).
    await banner.getByRole('button', { name: 'Undo' }).click();
    await banner.waitFor({ state: 'detached' });
    await waitForMarkdown(e2e, DOC3, (md) => md.includes(BETA) && !md.includes(ALPHA));
    expect(blursOf(await e2e.getEdit(DOC3, IMAGE))).toHaveLength(0);
    await expect.poll(() => editor(page).innerText()).toContain(BETA);
    await (await nearImage(docImage(page))).locator('img').waitFor();

    // 6. It holds across a reload.
    await page.reload();
    await editor(page).waitFor({ state: 'visible' });
    await expect.poll(() => editor(page).innerText()).toContain(BETA);
    expect(await editor(page).innerText()).not.toContain(ALPHA);
    await page.context().close();
  });

  it('Save version takes a manual version once and says when nothing changed', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC3);
    await typeAtEnd(page, 'manual version text');
    await page.getByRole('button', { name: 'History' }).click();
    const drawer = page.getByRole('dialog', { name: 'Version history' });
    await drawer.getByRole('button', { name: 'Save version' }).click();
    await page.getByText('Version saved').waitFor();
    const list = await versions();
    expect(list[0]).toMatchObject({ kind: 'manual' });
    expect(await e2e.getDoc(DOC3).then((d) => d.markdown)).toContain('manual version text');
    await drawer.locator(`[data-version-id="${list[0]!.id}"][aria-current="true"]`).waitFor();
    await drawer.getByRole('button', { name: 'Save version' }).click();
    await page.getByText('No changes since the last version').waitFor();
    expect(await versions()).toHaveLength(list.length);
    await page.keyboard.press('Escape');
    await drawer.waitFor({ state: 'detached' });
    await page.context().close();
  });
});

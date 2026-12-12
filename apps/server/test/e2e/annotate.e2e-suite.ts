/**
 * Image editor in a real browser: draw a rectangle, close, reload, reopen, move it.
 * The layer on the server is the source of truth for every assertion.
 */
import type { EditLayer } from '@snapdoc/contracts';
import type { Locator, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DOC3, editor, nearImage, openDoc, startE2E, type E2E } from './harness.js';

const IMAGE = 'billing-redaction-screen.png';

let e2e: E2E;
beforeAll(async () => {
  e2e = await startE2E();
});
afterAll(async () => {
  await e2e?.close();
});

interface Rect {
  id: string;
  type: 'rect';
  box: { x: number; y: number; w: number; h: number };
}
const rectsOf = (layer: EditLayer | null): Rect[] => (layer?.items ?? []).filter((i): i is Rect & EditLayer['items'][number] => i.type === 'rect');

/** Poll the stored layer until some rectangle satisfies `ok`. */
async function waitForRect(load: () => Promise<EditLayer | null>, ok: (rect: Rect) => boolean, timeout = 15_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (rectsOf(await load()).some(ok)) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('the stored edit layer never showed the expected rectangle');
}

/** Open the image editor from the document and wait for the stage to be ready. */
async function openImageEditor(page: Page): Promise<Locator> {
  // The screenshot is far below the fold: it is drawn (and clickable) only once scrolled near.
  const view = await nearImage(editor(page).locator(`.image-view[data-image-name="${IMAGE}"]`).first());
  await view.locator('[role="button"]').first().click();
  const dialog = page.getByRole('dialog', { name: /Edit image/ });
  await dialog.waitFor();
  await dialog.locator('.konvajs-content canvas').first().waitFor({ timeout: 30_000 });
  // The tool rail only shows with the loaded editor; the layout has to settle before drawing.
  await dialog.getByRole('button', { name: /^Rectangle/ }).waitFor();
  await stageSettled(dialog);
  return dialog;
}

/** Poll the stage's bounding box until three consecutive reads (50 ms apart) agree: the layout stopped moving. */
async function stageSettled(dialog: Locator, timeout = 10_000): Promise<void> {
  const stage = dialog.locator('.konvajs-content').first();
  const deadline = Date.now() + timeout;
  let previous = '';
  let stable = 0;
  while (Date.now() < deadline) {
    const box = await stage.boundingBox();
    const key = box ? `${box.x},${box.y},${box.width},${box.height}` : '';
    stable = key !== '' && key === previous ? stable + 1 : 0;
    if (stable >= 2) return;
    previous = key;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('the image editor stage never stopped moving');
}

/** Screen points of a drag across the middle of the stage. */
async function stagePoints(dialog: Locator): Promise<{ from: { x: number; y: number }; to: { x: number; y: number } }> {
  const box = await dialog.locator('.konvajs-content').first().boundingBox();
  if (!box) throw new Error('stage has no box');
  return {
    from: { x: box.x + box.width * 0.4, y: box.y + box.height * 0.4 },
    to: { x: box.x + box.width * 0.55, y: box.y + box.height * 0.55 },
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

describe('image editor', () => {
  it('a drawn rectangle is stored, survives a reload, and can be moved', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC3);
    expect(await e2e.getEdit(DOC3, IMAGE)).toBeNull();

    // Draw.
    let dialog = await openImageEditor(page);
    const { from, to } = await stagePoints(dialog);
    await dialog.getByRole('button', { name: /^Rectangle/ }).click();
    await drag(page, from, to);
    // Drawing returns to the select tool with the new rectangle selected: its inspector shows Delete.
    await dialog.getByRole('button', { name: /^Delete/ }).waitFor();
    await closeEditor(dialog);

    const layer = await e2e.getEdit(DOC3, IMAGE);
    const drawn = rectsOf(layer);
    expect(layer?.items).toHaveLength(1);
    expect(drawn).toHaveLength(1);
    const first = drawn[0]!.box;
    expect(first.w).toBeGreaterThan(20);
    expect(first.h).toBeGreaterThan(20);

    // Reload: the document shows the composite, the editor shows the stored rectangle.
    await page.reload();
    await editor(page).waitFor({ state: 'visible' });
    dialog = await openImageEditor(page);
    const again = await stagePoints(dialog);
    // The same viewport and fit: the rectangle sits where it was drawn. Drag from its middle.
    const middle = { x: (again.from.x + again.to.x) / 2, y: (again.from.y + again.to.y) / 2 };
    await drag(page, middle, { x: middle.x + 80, y: middle.y + 50 });
    await dialog.getByRole('button', { name: /^Delete/ }).waitFor(); // selected after the click
    // Wait for the move itself to reach the server (the "Saved" badge is shown from load, so it proves nothing).
    await waitForRect(() => e2e.getEdit(DOC3, IMAGE), (r) => r.id === drawn[0]!.id && r.box.x > first.x + 20);
    await closeEditor(dialog);

    const moved = rectsOf(await e2e.getEdit(DOC3, IMAGE));
    expect(moved).toHaveLength(1);
    expect(moved[0]!.id).toBe(drawn[0]!.id);
    expect(moved[0]!.box.x).toBeGreaterThan(first.x + 20);
    expect(moved[0]!.box.y).toBeGreaterThan(first.y + 10);
    expect(moved[0]!.box.w).toBeCloseTo(first.w, 3);
    expect(moved[0]!.box.h).toBeCloseTo(first.h, 3);
  });
});

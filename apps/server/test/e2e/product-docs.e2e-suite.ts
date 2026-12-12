/**
 * The in-product docs open cleanly in the editor of the BUILT app: listed beside the samples, no
 * page errors, every screenshot drawn (with its shipped step layer where it has one), every
 * process map rendered as a map, and the document saved state reached without edits.
 * Writes stills of each doc to test/out/docs-in-app-<id>.png.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { editor, nearImage, openDoc, REPO_ROOT, startE2E, VIEWPORT, type E2E } from './harness.js';

const PRODUCT = path.join(REPO_ROOT, 'docs', 'product');
const OUT = path.join(REPO_ROOT, 'apps', 'server', 'test', 'out');
const DOCS = existsSync(PRODUCT)
  ? readdirSync(PRODUCT).filter((name) => statSync(path.join(PRODUCT, name)).isDirectory()).sort()
  : [];

let e2e: E2E;
beforeAll(async () => { e2e = await startE2E({ extraSeedDirs: [PRODUCT] }); });
afterAll(async () => { await e2e?.close(); });

async function withPage(fn: (page: Page, errors: string[]) => Promise<void>): Promise<void> {
  const context = await e2e.browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  try {
    await fn(page, errors);
  } finally {
    await context.close().catch(() => undefined);
  }
}

describe('in-product docs open in the editor', () => {
  it.each(DOCS)('%s', async (id) => {
    const markdown = readFileSync(path.join(PRODUCT, id, 'document.md'), 'utf8');
    const images = [...markdown.matchAll(/!\[[^\]]*\]\(\.\/images\/([^)\s]+)\)/g)].length;
    const maps = [...markdown.matchAll(/^```snapdoc-flow$/gm)].length;
    const edited = existsSync(path.join(PRODUCT, id, 'edits')) ? readdirSync(path.join(PRODUCT, id, 'edits')).length : 0;

    await withPage(async (page, errors) => {
      await openDoc(e2e, page, id);
      const title = markdown.split('\n')[0]!.replace(/^#\s+/, '');
      await expect.poll(() => editor(page).locator('h1').first().textContent()).toBe(title);
      // Every screenshot node is drawn: annotated ones as a canvas with their layer, others as <img>.
      await expect.poll(() => page.locator('[data-image-name]').count(), { timeout: 15_000 }).toBe(images);
      // A screenshot is drawn once it is within a few screens of the scroll area, so bring each one near first.
      for (const view of await page.locator('[data-image-name]').all()) await nearImage(view);
      await expect.poll(() => page.locator('[data-image-name] canvas').count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(edited);
      await expect.poll(() => page.locator('.flow-view').count(), { timeout: 15_000 }).toBe(maps);
      // A standalone capture takes the column width (an annotated one is a canvas: it must not
      // shrink-wrap to the canvas default of 300 px).
      const widths = await page.locator('[data-image-name]').evaluateAll((views) => views.map((view) => view.getBoundingClientRect().width));
      for (const width of widths) expect(width, `capture width in ${id}`).toBeGreaterThan(400);
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map((image) => image.decode().catch(() => undefined)));
      });
      await page.evaluate(() => {
        window.scrollTo(0, 0);
        document.querySelector('.snap-scroller')?.scrollTo(0, 0); // back to the top after bringing each capture near
      });
      await page.screenshot({ path: path.join(OUT, `docs-in-app-${id}.png`) });
      expect(errors, `page errors in ${id}`).toEqual([]);
    });
  });
});

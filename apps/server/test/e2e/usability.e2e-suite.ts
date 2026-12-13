import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from 'playwright';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { FakeAiAdapter } from '../../src/adapters/ai-fake.js';
import { DEFAULT_AI_TIMEOUTS } from '../../src/services/ai.js';
import { validateWriting } from '@snapdoc/markdown';
import { flowFence, SEED_GRAPH } from './flow-helpers.js';
import { editor, makePng, openDoc, REPO_ROOT, removeDir, startE2E, type E2E } from './harness.js';

const root = mkdtempSync(path.join(tmpdir(), 'usability-'));
const seed = {
  mixed: 'Check **invoice** and *total* with `pay` [here](https://example.org).',
  link: 'Check [payment](https://example.org) today.',
  stale: '# Invoice\n\nCheck payment today.',
  table: '| Item | Price |\n| --- | --- |\n| A | B |',
  image: '# Invoice checks\n\nCheck payment.\n\n![Receipt](./images/test.png)',
  map: flowFence(SEED_GRAPH),
  short: '# Check balance NOW',
};
let app: E2E;
let page: Page;
let timeoutRuns = 0;
beforeAll(async () => {
  for (const [name, md] of Object.entries(seed)) {
    const dir = path.join(root, 'ux-' + name);
    mkdirSync(path.join(dir, 'images'), { recursive: true });
    writeFileSync(path.join(dir, 'document.md'), md + '\n');
    if (name === 'image') writeFileSync(path.join(dir, 'images/test.png'), makePng());
  }
  app = await startE2E({ extraSeedDirs: [root, path.join(REPO_ROOT, 'docs/product')], ai: new FakeAiAdapter({
    respondWriting: r => r.instruction === 'timeout' && ++timeoutRuns === 1 ? { error: 'timeout' } : { text: 'securely' },
    respond: (feature, selection) => ({ text: feature === 'shorten' ? 'Check your balance now.' : selection.replace('Check', 'Verify') }),
  }) });
});
afterAll(async () => { await app?.close(); removeDir(root); });
afterEach(async () => { await page?.close(); });

async function open(id: keyof typeof seed) {
  page = await app.browser.newPage({ viewport: { width: id === 'map' ? 390 : 1440, height: 844 } });
  page.setDefaultTimeout(10000);
  await openDoc(app, page, 'ux-' + id);
  await page.getByTestId('ai-button').waitFor();
}
const button = (name: string) => page.getByRole('button', { name, exact: true });
const key = (name: string) => page.keyboard.press(name);
const card = () => page.getByTestId('ai-card');
async function generate(prompt: string) {
  await key('Control+j');
  await card().locator('textarea').fill(prompt);
  await button('Generate').click();
}

it('O1 allows cold startup and keeps timeout clear of the image', async () => {
  expect.soft(DEFAULT_AI_TIMEOUTS.firstByteMs).toBeGreaterThan(20000);
  await open('image');
  await editor(page).locator('p').first().click();
  await generate('timeout');
  await button('Retry').waitFor();
  const box = (await card().boundingBox())!;
  // ProseMirror also renders zero-height separator images immediately beside the caret.
  const screenshot = editor(page).locator('.image-view[data-image-name="test.png"]');
  expect(box.y + box.height).toBeLessThanOrEqual((await screenshot.boundingBox())!.y);
  expect(await card().innerText()).toContain('AI timed out.');
  await button('Retry').click();
  await button('Accept').waitFor();
  expect(timeoutRuns).toBe(2);
});

it('O2 preserves mixed marks through review and undo', async () => {
  await open('mixed');
  await editor(page).focus();
  await editor(page).locator('p').first().evaluate(el => {
    const first = el.firstChild as Text;
    const last = el.lastChild as Text;
    getSelection()?.setBaseAndExtent(first, 0, last, last.length);
  });
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.getByTestId('ai-button').click(); await page.getByTestId('ai-action-rewrite').click();
  await button('Accept').click();
  await editor(page).getByText(/^Verify/).first().waitFor();
  expect(await editor(page).locator('strong,em,code,a').allTextContents()).toEqual(['invoice','total','pay','here']);
  expect(await editor(page).locator('a').getAttribute('href')).toContain('example.org');
  await key('Control+z');
  expect(await editor(page).textContent()).toContain('Check invoice');
});

it('B1 manages blank guides with recoverable deletion', async () => {
  await open('image');
  const docs = () => page.getByTestId('documents-button').click();
  await docs(); await button('New guide').click();
  await editor(page).locator('p:only-child').waitFor();
  await docs(); await button('Rename').click();
  await page.getByLabel('Guide title').fill('Practice');
  await button('Save title').click();
  await editor(page).locator('h1').filter({hasText:'Practice'}).waitFor();
  const practice = page.url();
  await docs(); await button('Delete').click();
  await button('Move to trash').click();
  await page.getByTestId('documents-popover').waitFor({state:'hidden'});
  await page.waitForURL(url => url.href !== practice);
  await editor(page).waitFor();
  await docs(); await button('Restore Practice').click();
  await page.waitForURL(practice);
  await editor(page).locator('h1').filter({hasText:'Practice'}).waitFor();
});

it('B2 explains how to enable recorded demo', async () => {
  expect(readFileSync(path.join(REPO_ROOT,'docs/product/10-how-snapdoc-works/document.md'),'utf8')).toContain('AI_ADAPTER=fake');
  await open('image');
  await openDoc(app, page, '10-how-snapdoc-works');
  await editor(page).getByText('AI_ADAPTER=fake', {exact:true}).waitFor();
  await page.locator('header').getByText('AI demo', {exact:true}).waitFor();
});

it('B3 explains table restrictions for both slash commands', async () => {
  await open('table');
  await editor(page).locator('td').first().click();
  for (const query of ['/map','/ai']) {
    await key('End'); await page.keyboard.type(' ' + query);
    await page.getByTestId('slash-menu').waitFor();
    expect.soft(await page.getByTestId('slash-menu').innerText()).toMatch(/outside the table/i);
    await key('Escape');
  }
});

it('B4 inserts at a plain caret next to linked prose', async () => {
  await open('link');
  await editor(page).locator('p').first().click();
  await key('End'); for (let i = 0; i < 6; i++) await key('ArrowLeft');
  await generate('insert securely'); await button('Accept').click();
  expect(await editor(page).textContent()).toContain('payment securely today.');
  expect(await editor(page).locator('a').textContent()).toBe('payment');
});

it('B5 recovers the stale instruction after a heading edit', async () => {
  await open('stale');
  await editor(page).locator('p').first().click(); await key('End');
  await generate('insert securely'); await button('Accept').waitFor();
  await editor(page).locator('h1').click(); await key('End'); await page.keyboard.type(' NOW');
  await button('Retry').click(); await button('Accept').waitFor(); await button('Edit prompt').click();
  expect(await card().locator('textarea').inputValue()).toBe('insert securely');
});

it('B6 rejects bracket placeholders at the seam', () => {
  expect(validateWriting('inline','[confirm]').ok).toBe(false);
});

it('B7 opens unedited images without a missing resource', async () => {
  await open('image');
  const response = page.waitForResponse(r => r.url().includes('/edits/'));
  await button('Edit image Receipt').click();
  expect((await response).ok()).toBe(true);
});

it('B8 rejects invented gaps and ordinal citations', () => {
  for (const answer of ['Details is empty.', 'Unresolved placeholders [1], [2], [3].'])
    expect.soft(validateWriting('summarize', answer).ok).toBe(false);
});

it('B9 downloads under the exported heading', async () => {
  await open('image');
  await editor(page).locator('h1').click();
  await key('End');
  await page.keyboard.type(' revised');
  await page.getByTestId('export-button').click();
  const link = page.getByTestId('export-download').first();
  await link.waitFor({state:'attached',timeout:30000});
  if (!await link.isVisible()) await page.getByTestId('export-tray-toggle').click();
  const download = page.waitForEvent('download');
  await link.click();
  expect((await download).suggestedFilename()).toBe('Invoice checks revised.pdf');
});

it('B10 shows a phone map scroll cue', async () => {
  await open('map');
  await page.locator('.flow-stage').first().waitFor();
  await page.getByText(/swipe.*map/i).first().waitFor();
});

it('B11 refuses a longer heading', async () => {
  await open('short');
  await editor(page).focus();
  await editor(page).locator('h1').first().evaluate(el => {
    const first = el.firstChild as Text;
    const last = el.lastChild as Text;
    getSelection()?.setBaseAndExtent(first, 0, last, last.length);
  });
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.getByTestId('ai-button').click(); await page.getByTestId('ai-action-shorten').click();
  await page.locator('[data-phase="ready"],[data-phase="unchanged"],[data-phase="failed"]').first().waitFor();
  expect(await button('Accept').count()).toBe(0);
});

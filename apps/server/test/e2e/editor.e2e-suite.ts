/**
 * Editor flows in a real browser against the built web app: markdown shortcuts, image paste,
 * and the two-tab conflict.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { caretToEnd, DOC1, DOC2, DOC3, editor, makePng, openDoc, saved, startE2E, waitForMarkdown, type E2E } from './harness.js';

let e2e: E2E;
beforeAll(async () => {
  e2e = await startE2E();
});
afterAll(async () => {
  await e2e?.close();
});

const imageNames = (markdown: string): string[] => [...markdown.matchAll(/\]\(\.\/images\/([^)\s]+)\)/g)].map((m) => m[1] as string);

describe('editor', () => {
  it('markdown shortcuts become structure and survive a reload', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC1);

    await caretToEnd(page);
    // The seed ends in a list: Enter twice leaves it for a fresh paragraph.
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('## Heading from e2e');
    await page.keyboard.press('Enter');
    await page.keyboard.type('- item one');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('**bold** text');

    const ed = editor(page);
    await ed.locator('h2', { hasText: 'Heading from e2e' }).waitFor();
    await ed.locator('li', { hasText: 'item one' }).waitFor();
    await ed.locator('strong', { hasText: 'bold' }).waitFor();

    const markdown = await waitForMarkdown(e2e, DOC1, (m) => m.includes('**bold** text'));
    await saved(page);
    expect(markdown).toContain('## Heading from e2e');
    expect(markdown).toContain('- item one');

    await page.reload();
    await ed.waitFor({ state: 'visible' });
    await ed.locator('h2', { hasText: 'Heading from e2e' }).waitFor();
    await ed.locator('li', { hasText: 'item one' }).waitFor();
    await ed.locator('strong', { hasText: 'bold' }).waitFor();
    const stored = (await e2e.getDoc(DOC1)).markdown;
    expect(stored).toContain('## Heading from e2e');
    expect(stored).toContain('- item one');
  });

  it('a pasted image is uploaded, referenced from the markdown and kept after reload', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC2);
    const before = new Set(imageNames((await e2e.getDoc(DOC2)).markdown));
    const imgsBefore = await editor(page).locator('.image-view').count();

    await caretToEnd(page);
    const png = makePng(160, 90).toString('base64');
    await page.evaluate((b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const data = new DataTransfer();
      data.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }));
      const target = document.querySelector('.ProseMirror');
      if (!target) throw new Error('editor not found');
      target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, png);

    await page.waitForFunction((n) => document.querySelectorAll('.ProseMirror .image-view').length > n, imgsBefore);
    const markdown = await waitForMarkdown(e2e, DOC2, (m) => imageNames(m).some((n) => !before.has(n)));
    const added = imageNames(markdown).filter((n) => !before.has(n));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatch(/^[0-9a-f]{16}\.png$/);
    expect(markdown).toContain(`](./images/${added[0]})`);
    await saved(page);

    await page.reload();
    await editor(page).locator(`.image-view[data-image-name="${added[0]}"]`).waitFor();
    expect(await editor(page).locator('.image-view').count()).toBe(imgsBefore + 1);
  });

  it('a second tab with a stale revision gets the conflict banner and can take the other text', async () => {
    // DOC3 is touched by no other test in this file (test 2 puts an image at the end of DOC2),
    // and it ends in a list item, so the caret at the end is in text.
    const a = await e2e.newPage();
    await openDoc(e2e, a, DOC3);
    const b = await e2e.newTab(a);
    await openDoc(e2e, b, DOC3);

    await caretToEnd(a);
    await a.keyboard.type(' TAB-A-EDIT');
    await waitForMarkdown(e2e, DOC3, (m) => m.includes('TAB-A-EDIT'));
    await saved(a);

    await caretToEnd(b);
    await b.keyboard.type(' TAB-B-EDIT');

    const banner = b.getByRole('alert').filter({ hasText: 'changed in another tab' });
    await banner.waitFor({ timeout: 20_000 });
    await banner.getByRole('button', { name: 'Keep mine' }).waitFor();
    const useTheirs = banner.getByRole('button', { name: 'Use theirs' });
    await useTheirs.waitFor();

    await useTheirs.click();
    await banner.waitFor({ state: 'detached' });
    // A task-list item matches on more than one element, so take the first.
    await editor(b).getByText('TAB-A-EDIT').first().waitFor();
    expect(await editor(b).innerText()).not.toContain('TAB-B-EDIT');

    const stored = (await e2e.getDoc(DOC3)).markdown;
    expect(stored).toContain('TAB-A-EDIT');
    expect(stored).not.toContain('TAB-B-EDIT');
  });
});

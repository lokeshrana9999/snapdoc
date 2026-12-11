/**
 * Inline AI in a real browser against the built web app. The model is never involved: the suite
 * injects a FakeAiAdapter (scripted replies, or the recorded demo examples), and the default
 * server (no `ai` option) proves AI stays out of sight when it is off.
 *
 * Every test types its own paragraph at the END of a seed document, so it controls the exact text
 * and the selection (set through the DOM selection, which ProseMirror reads back).
 */
import type { Locator, Page } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_ANSWERS, DEMO_EXAMPLE, FakeAiAdapter } from '../../src/adapters/ai-fake.js';
import { caretToEnd, DOC1, DOC3, editor, openDoc, saved, startE2E, waitForMarkdown, type E2E } from './harness.js';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function until(what: string, ok: () => boolean | Promise<boolean>, timeout = 10_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await ok()) return;
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Put the caret in a new top-level paragraph at the end of the document and type `text` there. */
async function newParagraph(page: Page, text: string): Promise<Locator> {
  await caretToEnd(page);
  const last = await editor(page).evaluate((el) => ({
    tag: el.lastElementChild?.tagName ?? '',
    empty: (el.lastElementChild?.textContent ?? '').trim() === '',
  }));
  // After a paragraph one Enter is enough; after a list (or an empty paragraph) leave it with two.
  await page.keyboard.press('Enter');
  if (last.tag !== 'P' || last.empty) await page.keyboard.press('Enter');
  await page.keyboard.type(text);
  return editor(page).locator(':scope > p').last();
}

/** Select `needle` inside `block` through the DOM selection (the editor reads it back). */
async function selectText(page: Page, block: Locator, needle: string): Promise<void> {
  await editor(page).focus();
  await block.evaluate((el, wanted) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let flat = '';
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      nodes.push(n as Text);
      flat += (n as Text).data;
    }
    const start = flat.indexOf(wanted);
    if (start < 0) throw new Error(`"${wanted}" not found in "${flat}"`);
    const at = (offset: number, preferEnd: boolean): [Text, number] => {
      let seen = 0;
      for (const node of nodes) {
        const end = seen + node.data.length;
        if (offset < end || (preferEnd && offset === end)) return [node, offset - seen];
        seen = end;
      }
      throw new Error('offset out of range');
    };
    const [sn, so] = at(start, false);
    const [en, eo] = at(start + wanted.length, true);
    window.getSelection()?.setBaseAndExtent(sn, so, en, eo);
  }, needle);
}

const card = (page: Page): Locator => page.getByTestId('ai-card');
const cardIn = (page: Page, phase: string): Locator => page.locator(`[data-testid="ai-card"][data-phase="${phase}"]`);

async function openMenu(page: Page): Promise<void> {
  await page.getByTestId('ai-button').click();
  await page.getByRole('menu', { name: 'AI actions' }).waitFor();
}

async function runAction(page: Page, feature: 'rewrite' | 'shorten' | 'fix_grammar' | 'steps'): Promise<void> {
  await openMenu(page);
  await page.getByTestId(`ai-action-${feature}`).click();
}

const text = async (locator: Locator): Promise<string> => (await locator.innerText()).replace(/\s+/g, ' ').trim();

/** Markdown lines of the stored document. */
const lines = (markdown: string): string[] => markdown.split('\n');

// ---------------------------------------------------------------------------------------------
// A scripted fake: deterministic replies keyed on (feature, selection), or hang on demand.
// ---------------------------------------------------------------------------------------------

const SCRIPT: Record<string, string> = {
  'rewrite:brown fox jumps': 'swift auburn fox leaps',
  'rewrite:one two three': 'uno dos tres',
  'shorten:long sentence exactly as it is': 'short',
  'fix_grammar:me and him goes home': 'He and I go home.',
  'rewrite:staged phrase here': 'phrase staged there',
  [`steps:${DEMO_EXAMPLE}`]: DEMO_ANSWERS.steps,
};

describe('inline AI on a scripted fake', () => {
  let e2e: E2E;
  let fake: FakeAiAdapter;
  let behaviour: 'script' | 'hang' = 'script';

  beforeAll(async () => {
    fake = new FakeAiAdapter({
      chunkDelayMs: 5,
      respond: (feature, selection) =>
        behaviour === 'hang' ? { hang: true } : { text: SCRIPT[`${feature}:${selection}`] ?? `UNSCRIPTED ${feature}:${selection}` },
    });
    e2e = await startE2E({ ai: fake });
  });
  afterEach(async () => {
    behaviour = 'script';
    // Nothing a test started may outlive it.
    await until('the fake to be idle', () => fake.active === 0);
  });
  afterAll(async () => {
    await e2e?.close();
  });

  it('rewrites a phrase mid-sentence: the card shows Original and Suggestion, Accept leaves prefix and suffix alone, and it persists', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC1);
    const p = await newParagraph(page, 'The quick brown fox jumps over the lazy dog today.');
    await selectText(page, p, 'brown fox jumps');

    // Ctrl+J is the keyboard route into the menu; it works because AI is available.
    await page.keyboard.press('Control+J');
    await page.getByRole('menu', { name: 'AI actions' }).waitFor();
    await page.getByTestId('ai-action-rewrite').click();

    await cardIn(page, 'ready').waitFor();
    expect(await text(page.getByTestId('ai-original'))).toBe('brown fox jumps');
    expect(await text(page.getByTestId('ai-suggestion'))).toBe('swift auburn fox leaps');
    // Staged only: the document still has the original wording.
    expect(await text(p)).toBe('The quick brown fox jumps over the lazy dog today.');

    await page.getByTestId('ai-accept').click();
    await card(page).waitFor({ state: 'detached' });
    const after = 'The quick swift auburn fox leaps over the lazy dog today.';
    expect(await text(editor(page).locator(':scope > p').last())).toBe(after);

    const markdown = await waitForMarkdown(e2e, DOC1, (m) => lines(m).includes(after));
    expect(markdown).not.toContain('brown fox jumps');
    await saved(page);

    await page.reload();
    await editor(page).waitFor({ state: 'visible' });
    await editor(page).getByText(after).waitFor();
    expect(lines((await e2e.getDoc(DOC1)).markdown)).toContain(after);
  });

  it('fix grammar on uniformly bold text keeps it bold', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC1);
    const p = await newParagraph(page, 'Grammar: **me and him goes home** and so on');
    await editor(page).locator('strong', { hasText: 'me and him goes home' }).waitFor();
    await selectText(page, p, 'me and him goes home');

    await runAction(page, 'fix_grammar');
    await cardIn(page, 'ready').waitFor();
    await page.getByTestId('ai-accept').click();
    await card(page).waitFor({ state: 'detached' });

    await editor(page).locator('strong', { hasText: 'He and I go home.' }).waitFor();
    const markdown = await waitForMarkdown(e2e, DOC1, (m) => m.includes('He and I go home.'));
    const line = lines(markdown).find((l) => l.includes('He and I go home.'));
    expect(line).toBeDefined();
    expect(line).toContain('**He and I go home.**');
    expect(line?.startsWith('Grammar: ')).toBe(true);
    expect(line).not.toContain('goes home');
  });

  it('Shorten then Discard changes neither the document text nor its stored revision', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC3);
    const original = 'Please keep this long sentence exactly as it is today.';
    const p = await newParagraph(page, original);
    await waitForMarkdown(e2e, DOC3, (m) => lines(m).includes(original));
    await saved(page);
    const before = await e2e.getDoc(DOC3);
    const requests = fake.requests.length;

    await selectText(page, p, 'long sentence exactly as it is');
    await runAction(page, 'shorten');
    await cardIn(page, 'ready').waitFor();
    expect(await text(page.getByTestId('ai-suggestion'))).toBe('short');
    expect(fake.requests.length).toBe(requests + 1);

    await page.getByTestId('ai-discard').click();
    await card(page).waitFor({ state: 'detached' });
    expect(await text(editor(page).locator(':scope > p').last())).toBe(original);

    await sleep(2500); // longer than the autosave debounce: a stray save would show up as a new rev
    const after = await e2e.getDoc(DOC3);
    expect(after.rev).toBe(before.rev);
    expect(after.markdown).toBe(before.markdown);
  });

  it('accepting is one undo step: Ctrl+Z removes only the typing after it, the next restores the phrase exactly', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC3);
    const p = await newParagraph(page, 'FIRST sentence one two three end.');
    await waitForMarkdown(e2e, DOC3, (m) => lines(m).includes('FIRST sentence one two three end.'));
    const originalMarkdown = (await e2e.getDoc(DOC3)).markdown;
    await selectText(page, p, 'one two three');

    await runAction(page, 'rewrite');
    await cardIn(page, 'ready').waitFor();
    await page.getByTestId('ai-accept').click();
    await card(page).waitFor({ state: 'detached' });
    const last = editor(page).locator(':scope > p').last();
    expect(await text(last)).toBe('FIRST sentence uno dos tres end.');

    // Type straight away (the accept leaves the new text selected, so collapse it first).
    await page.keyboard.press('End');
    await page.keyboard.type(' LAST');
    expect(await text(last)).toBe('FIRST sentence uno dos tres end. LAST');

    await page.keyboard.press('Control+Z');
    expect(await text(last)).toBe('FIRST sentence uno dos tres end.');
    await page.keyboard.press('Control+Z');
    expect(await text(last)).toBe('FIRST sentence one two three end.');
    expect(await text(last)).toContain('FIRST');

    const markdown = await waitForMarkdown(e2e, DOC3, (m) => lines(m).includes('FIRST sentence one two three end.'));
    expect(markdown).toBe(originalMarkdown);
  });

  it('typing while a run is in flight makes it stale: the run is aborted and nothing can be accepted', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC1);
    const original = 'Stale run: one two three stays as typed.';
    const p = await newParagraph(page, original);
    await selectText(page, p, 'one two three');
    behaviour = 'hang';
    const requests = fake.requests.length;

    await runAction(page, 'rewrite');
    await cardIn(page, 'running').waitFor();
    await until('the fake to be running', () => fake.active === 1);
    expect(fake.requests.length).toBe(requests + 1);

    await page.keyboard.press('End');
    await page.keyboard.type('!');

    await cardIn(page, 'stale').waitFor();
    expect(await text(page.getByTestId('ai-message'))).toContain('The document changed');
    expect(await page.getByTestId('ai-accept').count()).toBe(0);
    await until('the aborted run to end', () => fake.active === 0);
    expect(await text(editor(page).locator(':scope > p').last())).toBe(`${original}!`);

    await page.getByTestId('ai-close').click();
    await card(page).waitFor({ state: 'detached' });
  });

  it('a run is also dropped when the user switches documents mid-stream', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC3);
    const p = await newParagraph(page, 'Switch away: one two three while it runs.');
    await selectText(page, p, 'one two three');
    behaviour = 'hang';

    await runAction(page, 'rewrite');
    await cardIn(page, 'running').waitFor();
    await until('the fake to be running', () => fake.active === 1);

    await openDoc(e2e, page, DOC1);
    await until('the abandoned run to be aborted', () => fake.active === 0);
    expect(await card(page).count()).toBe(0);
  });

  it('Cancel and Esc abort a running request and leave the document alone', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC1);
    const original = 'Cancel me: one two three, then carry on.';
    const p = await newParagraph(page, original);
    await waitForMarkdown(e2e, DOC1, (m) => lines(m).includes(original));
    await saved(page);
    const before = await e2e.getDoc(DOC1);
    behaviour = 'hang';

    await selectText(page, p, 'one two three');
    await runAction(page, 'rewrite');
    await cardIn(page, 'running').waitFor();
    await until('the fake to be running', () => fake.active === 1);
    await page.getByTestId('ai-cancel').click();
    await card(page).waitFor({ state: 'detached' });
    await until('the canceled run to end', () => fake.active === 0);
    expect(await text(editor(page).locator(':scope > p').last())).toBe(original);

    // Esc does the same from the keyboard.
    await selectText(page, p, 'one two three');
    await runAction(page, 'rewrite');
    await cardIn(page, 'running').waitFor();
    await until('the fake to be running again', () => fake.active === 1);
    await page.keyboard.press('Escape');
    await card(page).waitFor({ state: 'detached' });
    await until('the escaped run to end', () => fake.active === 0);
    expect(await text(editor(page).locator(':scope > p').last())).toBe(original);

    await sleep(2000);
    const after = await e2e.getDoc(DOC1);
    expect(after.rev).toBe(before.rev);
    expect(after.markdown).toBe(before.markdown);
  });

  it('a staged suggestion is not part of the document: the saved text is still the original', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC3);
    const original = 'Staged: staged phrase here remains until accepted.';
    const p = await newParagraph(page, original);
    await waitForMarkdown(e2e, DOC3, (m) => lines(m).includes(original));
    await saved(page);
    const before = await e2e.getDoc(DOC3);

    await selectText(page, p, 'staged phrase here');
    await runAction(page, 'rewrite');
    await cardIn(page, 'ready').waitFor();
    expect(await text(page.getByTestId('ai-suggestion'))).toBe('phrase staged there');

    // Long enough for any autosave or version trigger to have fired; none must carry the suggestion.
    await sleep(2500);
    expect(await editor(page).innerText()).not.toContain('phrase staged there');
    const during = await e2e.getDoc(DOC3);
    expect(during.markdown).toBe(before.markdown);
    expect(during.rev).toBe(before.rev);
    expect(during.markdown).not.toContain('phrase staged there');

    await page.keyboard.press('Escape'); // discards the staged suggestion
    await card(page).waitFor({ state: 'detached' });
  });

  it('Turn into steps: preview as an ordered list, Accept makes a native list that persists', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC1);
    const p = await newParagraph(page, DEMO_EXAMPLE);
    const olBefore = await editor(page).locator('ol').count();
    await selectText(page, p, DEMO_EXAMPLE);

    await runAction(page, 'steps');
    await cardIn(page, 'ready').waitFor();
    const preview = page.locator('[data-testid="ai-suggestion"]');
    expect(await preview.evaluate((el) => el.tagName)).toBe('OL');
    expect(await preview.locator('li').count()).toBe(5);
    expect(await preview.locator('li').allInnerTexts()).toEqual(DEMO_ANSWERS.steps.split('\n'));

    await page.getByTestId('ai-accept').click();
    await card(page).waitFor({ state: 'detached' });
    expect(await editor(page).locator('ol').count()).toBe(olBefore + 1);
    const list = editor(page).locator('ol').last();
    expect(await list.locator(':scope > li').count()).toBe(5);
    expect(await list.locator(':scope > li').allInnerTexts()).toEqual(DEMO_ANSWERS.steps.split('\n'));
    expect(await editor(page).locator('p', { hasText: DEMO_EXAMPLE }).count()).toBe(0);

    const steps = DEMO_ANSWERS.steps.split('\n');
    const markdown = await waitForMarkdown(e2e, DOC1, (m) => m.includes(`1. ${steps[0]}`));
    steps.forEach((step, i) => expect(lines(markdown)).toContain(`${i + 1}. ${step}`));
    expect(markdown).not.toContain(DEMO_EXAMPLE);
    await saved(page);

    await page.reload();
    await editor(page).waitFor({ state: 'visible' });
    const reloaded = editor(page).locator('ol').last();
    await reloaded.locator(':scope > li').nth(4).waitFor();
    expect(await editor(page).locator('ol').count()).toBe(olBefore + 1);
    expect(await reloaded.locator(':scope > li').allInnerTexts()).toEqual(steps);
  });

  it('Turn into steps: editing a step, then Undo twice, brings back the original paragraph exactly', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC3);
    const p = await newParagraph(page, DEMO_EXAMPLE);
    await waitForMarkdown(e2e, DOC3, (m) => lines(m).includes(DEMO_EXAMPLE));
    await saved(page);
    const paragraphMarkdown = (await e2e.getDoc(DOC3)).markdown;
    const olBefore = await editor(page).locator('ol').count();
    await selectText(page, p, DEMO_EXAMPLE);

    await runAction(page, 'steps');
    await cardIn(page, 'ready').waitFor();
    await page.getByTestId('ai-accept').click();
    await card(page).waitFor({ state: 'detached' });
    const list = editor(page).locator('ol').last();
    await list.locator(':scope > li').nth(4).waitFor();

    // Edit a step (a click puts the caret in it), then undo that typing, then the AI step.
    const second = list.locator(':scope > li').nth(1);
    await second.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' (edited)');
    expect(await text(second)).toBe('Enable single sign-on. (edited)');

    await page.keyboard.press('Control+Z');
    expect(await text(second)).toBe('Enable single sign-on.');
    expect(await editor(page).locator('ol').count()).toBe(olBefore + 1);

    await page.keyboard.press('Control+Z');
    expect(await editor(page).locator('ol').count()).toBe(olBefore);
    expect(await text(editor(page).locator(':scope > p').last())).toBe(DEMO_EXAMPLE.replace(/\s+/g, ' '));
    const markdown = await waitForMarkdown(e2e, DOC3, (m) => m === paragraphMarkdown);
    expect(markdown).toBe(paragraphMarkdown);
  });

  it('an ineligible selection (a link, or two blocks) disables the actions and sends nothing', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC1);
    const requests = fake.requests.length;
    const features = ['rewrite', 'shorten', 'fix_grammar', 'steps'] as const;

    // A selection that includes a link (the SAML spec link in the seed's Step 2 paragraph).
    const linked = editor(page).locator('p', { hasText: 'Reference documentation for SAML assertion formats' }).first();
    await linked.scrollIntoViewIfNeeded();
    await selectText(page, linked, 'is available in the OASIS SAML 2.0 Core Specification');
    await openMenu(page);
    for (const feature of features) expect(await page.getByTestId(`ai-action-${feature}`).isDisabled()).toBe(true);
    expect(await page.getByTestId('ai-action-rewrite').getAttribute('title')).toBe("AI can't edit links, code or images yet.");
    await page.keyboard.press('Escape');
    await page.getByRole('menu', { name: 'AI actions' }).waitFor({ state: 'detached' });

    // A selection across two paragraphs.
    await newParagraph(page, 'Block one of two.');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Block two of two.');
    await page.keyboard.press('Shift+ArrowUp');
    await openMenu(page);
    for (const feature of features) expect(await page.getByTestId(`ai-action-${feature}`).isDisabled()).toBe(true);
    expect(await page.getByTestId('ai-action-rewrite').getAttribute('title')).toBe('Select text within one paragraph.');
    await page.keyboard.press('Escape');

    // A collapsed caret is not a selection either.
    await page.keyboard.press('End');
    await openMenu(page);
    for (const feature of features) expect(await page.getByTestId(`ai-action-${feature}`).isDisabled()).toBe(true);
    await page.keyboard.press('Escape');

    expect(fake.requests.length).toBe(requests);
    expect(fake.active).toBe(0);
    expect(await card(page).count()).toBe(0);
  });
});

describe('inline AI switched off (the default under tests)', () => {
  let e2e: E2E;
  const saved$ = process.env.AI_ADAPTER;

  beforeAll(async () => {
    // "Default" means no injected port and no AI_ADAPTER: a developer's shell must not change that.
    delete process.env.AI_ADAPTER;
    try {
      e2e = await startE2E();
    } finally {
      if (saved$ !== undefined) process.env.AI_ADAPTER = saved$;
    }
  });
  afterAll(async () => {
    await e2e?.close();
  });

  it('shows no AI button and no AI chip, reports provider none, and editing still works', async () => {
    const res = await fetch(`${e2e.baseUrl}/api/ai/status`, { cache: 'no-store' });
    expect(res.status).toBe(200);
    const status = (await res.json()) as { available: boolean; provider: string; reason: string };
    expect(status.provider).toBe('none');
    expect(status.available).toBe(false);

    const page = await e2e.newPage();
    const probe = page.waitForResponse((r) => r.url().endsWith('/api/ai/status'));
    await openDoc(e2e, page, DOC1);
    await probe; // the page asked, and got "none"
    await sleep(300);

    expect(await page.getByTestId('ai-chip').count()).toBe(0);
    expect(await page.getByTestId('ai-button').count()).toBe(0);
    expect(await page.getByTestId('ai-card').count()).toBe(0);

    // Ctrl+J is not swallowed and opens nothing; the editor works as before.
    await caretToEnd(page);
    await page.keyboard.press('Control+J');
    expect(await page.getByRole('menu', { name: 'AI actions' }).count()).toBe(0);
    await page.keyboard.type(' NO-AI-EDIT');
    await waitForMarkdown(e2e, DOC1, (m) => m.includes('NO-AI-EDIT'));
  });
});

describe('inline AI demo mode (the default recorded-examples fake)', () => {
  let e2e: E2E;
  let fake: FakeAiAdapter;

  beforeAll(async () => {
    fake = new FakeAiAdapter({ chunkDelayMs: 5 });
    e2e = await startE2E({ ai: fake });
  });
  afterAll(async () => {
    await e2e?.close();
  });

  it('the chip says AI demo and its popover shows the recorded example; copying never edits the document', async () => {
    const page = await e2e.newPage();
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: e2e.baseUrl });
    await openDoc(e2e, page, DOC1);
    const before = (await e2e.getDoc(DOC1)).markdown;

    const chip = page.getByTestId('ai-chip');
    await chip.waitFor();
    expect(await chip.getAttribute('data-state')).toBe('demo');
    expect(await chip.innerText()).toContain('AI demo');

    await chip.click();
    const popover = page.getByTestId('ai-chip-popover');
    await popover.waitFor();
    expect(await text(page.getByTestId('ai-chip-example'))).toBe(DEMO_EXAMPLE.replace(/\s+/g, ' '));
    expect(await popover.innerText()).toContain('Recorded examples. No model is called.');

    await page.getByTestId('ai-chip-copy-example').click();
    await page.getByTestId('ai-chip-copy-example').getByText('Copied').waitFor();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(DEMO_EXAMPLE);

    await page.keyboard.press('Escape');
    await popover.waitFor({ state: 'detached' });
    await sleep(1500);
    expect((await e2e.getDoc(DOC1)).markdown).toBe(before);
    expect(fake.requests.length).toBe(0);
  });

  it('the README demo path: paste the example, select it, Turn into steps, Accept, Undo', async () => {
    const page = await e2e.newPage();
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: e2e.baseUrl });
    await openDoc(e2e, page, DOC3);

    await page.getByTestId('ai-chip').click();
    await page.getByTestId('ai-chip-copy-example').click();
    await page.getByTestId('ai-chip-copy-example').getByText('Copied').waitFor();
    await page.keyboard.press('Escape');

    // A new paragraph at the end, then paste.
    await caretToEnd(page);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Control+V');
    const p = editor(page).locator(':scope > p').last();
    await p.getByText('Test the connection before inviting your team.').waitFor();
    expect(await text(p)).toBe(DEMO_EXAMPLE);
    await waitForMarkdown(e2e, DOC3, (m) => lines(m).includes(DEMO_EXAMPLE));
    const paragraphMarkdown = (await e2e.getDoc(DOC3)).markdown;
    const olBefore = await editor(page).locator('ol').count();

    await selectText(page, p, DEMO_EXAMPLE);
    await runAction(page, 'steps');
    await cardIn(page, 'ready').waitFor();
    expect(await page.locator('[data-testid="ai-suggestion"] li').count()).toBe(5);
    await page.getByTestId('ai-accept').click();
    await card(page).waitFor({ state: 'detached' });
    const list = editor(page).locator('ol').last();
    expect(await list.locator(':scope > li').count()).toBe(5);
    expect(await editor(page).locator('ol').count()).toBe(olBefore + 1);

    await page.keyboard.press('Control+Z');
    expect(await editor(page).locator('ol').count()).toBe(olBefore);
    expect(await text(editor(page).locator(':scope > p').last())).toBe(DEMO_EXAMPLE);
    await waitForMarkdown(e2e, DOC3, (m) => m === paragraphMarkdown);
  });

  it('a selection that is not the recorded example gets the demo-unmatched message, no retry, and no edit', async () => {
    const page = await e2e.newPage();
    await openDoc(e2e, page, DOC1);
    const p = await newParagraph(page, 'Some other text that is not the recorded example.');
    await waitForMarkdown(e2e, DOC1, (m) => lines(m).includes('Some other text that is not the recorded example.'));
    await saved(page);
    const before = await e2e.getDoc(DOC1);
    const requests = fake.requests.length;

    await selectText(page, p, 'other text that is not');
    await runAction(page, 'rewrite');
    await cardIn(page, 'failed').waitFor();
    expect(await text(page.getByTestId('ai-message'))).toBe('This demo only knows its recorded example. Copy it from the AI demo chip.');
    expect(await page.getByTestId('ai-retry').count()).toBe(0);
    expect(fake.requests.length).toBe(requests + 1);

    await page.getByTestId('ai-close').click();
    await card(page).waitFor({ state: 'detached' });
    await sleep(1500);
    const after = await e2e.getDoc(DOC1);
    expect(after.rev).toBe(before.rev);
    expect(after.markdown).toBe(before.markdown);
  });
});

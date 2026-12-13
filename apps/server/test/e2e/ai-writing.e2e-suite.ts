import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Locator, Page } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  DEMO_INLINE_PROMPT, DEMO_PREREQUISITES_PROMPT, DEMO_SUMMARY_PROSE, DEMO_WRITING_PROMPT,
  type AiRunRequest, type AiStatus, type AiWritingRequest,
} from '@snapdoc/contracts';
import { markdownToPM, pmToMarkdown } from '@snapdoc/markdown';
import { DEMO_ANSWERS, DEMO_EXAMPLE, DEMO_WRITING_ANSWERS, FakeAiAdapter, recordedWriting } from '../../src/adapters/ai-fake.js';
import { NoneAiAdapter } from '../../src/adapters/ai-none.js';
import { AiError, type AiChunk } from '../../src/ports.js';
import { flowFence, SEED_GRAPH } from './flow-helpers.js';
import { editor, makePng, openDoc, REPO_ROOT, removeDir, saved, startE2E, waitForMarkdown, type E2E } from './harness.js';

const OUT = path.join(REPO_ROOT, 'apps/server/test/out');
const blankContext = { title: '', heading: '', prefix: '', suffix: '', before: '', after: '' };
const blockBody = { feature: 'write', mode: 'blocks', instruction: DEMO_WRITING_PROMPT, context: blankContext };
const shapes = [
  { width: 1440, reducedMotion: 'no-preference' },
  { width: 1440, reducedMotion: 'reduce' },
  { width: 390, reducedMotion: 'no-preference' },
  { width: 390, reducedMotion: 'reduce' },
] as const;

const seed: Record<string, string> = {
  blank: '', accept: '', cursor: 'Select  now.\n', discard: '', retry: '', typing: 'Choose\n',
  'undo-inline': 'Select  now.\n', 'undo-blocks': '', 'undo-prior': 'Select  now.\n',
  stop: '', off: '', signin: '', limits: '', timeout: '', unsafe: '', selection: DEMO_EXAMPLE + '\n',
  keyboard: '', reduced: '', narrow: '', summary: DEMO_SUMMARY_PROSE + '\n', overflow: 'x'.repeat(8001) + '\n',
  private: pmToMarkdown(markdownToPM([
    'Keep this prose.',
    '![SECRET_ALT](./images/secret-path.png)',
    '```txt\nSECRET_CODE\n```',
    flowFence({ ...SEED_GRAPH, nodes: SEED_GRAPH.nodes.map((node, i) => i === 0 ? { ...node, label: 'SECRET_MAP' } : node) }),
    'Near the end.',
  ].join('\n\n'))),
  other: 'This is the other document.\n',
};

type Script = (request: AiWritingRequest, signal: AbortSignal) => AsyncIterable<AiChunk>;
type Seen = { runs: AiRunRequest[]; statuses: string[]; saves: string[] };

function barrier() {
  const gate = Promise.withResolvers<void>();
  return {
    release: () => gate.resolve(),
    wait(signal: AbortSignal) {
      if (signal.aborted) return Promise.reject(new AiError('canceled'));
      return new Promise<void>((resolve, reject) => {
        const abort = () => reject(new AiError('canceled'));
        signal.addEventListener('abort', abort, { once: true });
        void gate.promise.then(resolve).finally(() => signal.removeEventListener('abort', abort));
      });
    },
  };
}

function hold(text = DEMO_WRITING_ANSWERS.draft, error?: 'timeout') {
  const gate = barrier();
  const script: Script = async function* (_request, signal) {
    yield { type: 'text', delta: text.slice(0, 14) };
    await gate.wait(signal);
    if (error) throw new AiError(error);
    yield { type: 'result', text, durationMs: 100 };
  };
  return { script, release: gate.release };
}

const outcome = (text: string): AiChunk => ({ type: 'result', text, durationMs: 30 });
const card = (page: Page) => page.getByTestId('ai-card');
const phase = (page: Page, value: string) => page.locator('[data-testid="ai-card"][data-phase="' + value + '"]');
const action = (page: Page, name: string) => card(page).getByRole('button', { name, exact: true });
const paragraph = (page: Page) => editor(page).locator(':scope > p').first();

async function paragraphAt(page: Page, offset: number) {
  const p = paragraph(page);
  await p.click({ position: { x: 4, y: 4 } });
  if (offset === 0) {
    await page.keyboard.press('Home');
    return;
  }
  await p.evaluate((element, pos) => {
    const text = [...element.childNodes].find((node) => node.nodeType === Node.TEXT_NODE);
    if (!text) throw new Error('Expected a text node for the caret');
    getSelection()?.collapse(text, pos);
  }, offset);
}

async function selectParagraph(page: Page) {
  await paragraphAt(page, 0);
  await paragraph(page).evaluate((element) => {
    const node = element.firstChild;
    if (!(node instanceof Text)) throw new Error('Expected plain text to select');
    getSelection()?.setBaseAndExtent(node, 0, node, node.length);
  });
  await twoFrames(page);
}

async function slash(page: Page, key = 'Enter') {
  await page.keyboard.type('/ai');
  const menu = page.getByTestId('slash-menu');
  await menu.getByRole('option', { name: /Write with AI/ }).waitFor();
  expect(await menu.getByRole('option').count()).toBe(1);
  await page.keyboard.press(key);
  await phase(page, 'compose').waitFor();
  await menu.waitFor({ state: 'detached' });
}

async function compose(page: Page, via: 'toolbar' | 'keyboard' | 'hint' = 'keyboard') {
  if (via === 'toolbar') await page.getByTestId('ai-button').click();
  else if (via === 'hint') await page.getByTestId('ai-writing-hint').click();
  else await page.keyboard.press('Control+j');
  await phase(page, 'compose').waitFor();
}

async function generate(page: Page, instruction = DEMO_WRITING_PROMPT) {
  await card(page).getByRole('textbox').fill(instruction);
  await action(page, 'Generate').click();
}

async function focused(locator: Locator) {
  await expect.poll(() => locator.evaluate((el) => el === document.activeElement)).toBe(true);
}

async function cleanHtml(page: Page) {
  return editor(page).evaluate((element) => {
    const clone = element.cloneNode(true) as Element;
    clone.querySelectorAll('.ProseMirror-widget').forEach((widget) => widget.remove());
    return clone.innerHTML;
  });
}

async function editorJson(page: Page) {
  return editor(page).evaluate((element) => (element as HTMLElement & { pmViewDesc: { node: { toJSON(): unknown } } }).pmViewDesc.node.toJSON());
}

async function twoFrames(page: Page) {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

describe.each(shapes)('Writing with AI at $width px, motion $reducedMotion', ({ width, reducedMotion }) => {
  let e2e: E2E;
  let disabled: E2E | undefined;
  let seedDir: string;
  let fake: FakeAiAdapter;
  let script: Script | undefined;
  let status: Partial<AiStatus>;
  const contexts: ReturnType<Page['context']>[] = [];
  const capture = width === 1440 && reducedMotion === 'no-preference';

  beforeAll(async () => {
    seedDir = mkdtempSync(path.join(tmpdir(), 'snapdoc-ai-writing-'));
    for (const [id, md] of Object.entries(seed)) {
      const root = path.join(seedDir, 'writing-' + id);
      mkdirSync(path.join(root, 'images'), { recursive: true });
      writeFileSync(path.join(root, 'document.md'), md);
      if (id === 'private') writeFileSync(path.join(root, 'images/secret-path.png'), makePng());
    }
    status = {};
    fake = new FakeAiAdapter({ status, chunkDelayMs: 0, respondWriting: (request, signal) => script?.(request, signal) ?? recordedWriting(request) });
    e2e = await startE2E({ ai: fake, extraSeedDirs: [seedDir] });
  });

  afterEach(async () => {
    for (const context of contexts.splice(0)) await context.close();
    script = undefined;
    Object.keys(status).forEach((key) => { delete status[key as keyof AiStatus]; });
    await expect.poll(() => fake.active).toBe(0);
  });

  afterAll(async () => {
    await disabled?.close();
    await e2e?.close();
    if (seedDir) removeDir(seedDir);
  });

  async function on(id: string, options: { off?: boolean; motion?: 'reduce' | 'no-preference'; narrow?: boolean } = {}) {
    const server = options.off ? (disabled ??= await startE2E({ ai: new NoneAiAdapter(), extraSeedDirs: [seedDir] })) : e2e;
    const pageWidth = options.narrow ? 390 : width;
    const context = await server.browser.newContext({
      viewport: { width: pageWidth, height: pageWidth === 390 ? 844 : 920 },
      hasTouch: pageWidth === 390,
      reducedMotion: options.motion ?? reducedMotion,
    });
    context.setDefaultTimeout(10_000);
    contexts.push(context);
    const page = await context.newPage();
    const seen: Seen = { runs: [], statuses: [], saves: [] };
    page.on('request', (request) => {
      const resource = new URL(request.url()).pathname;
      if (resource === '/api/ai/run' && request.method() === 'POST') seen.runs.push(request.postDataJSON() as AiRunRequest);
      if (resource.startsWith('/api/ai/status')) seen.statuses.push(request.method() + ' ' + resource);
      if (resource.startsWith('/api/docs/') && request.method() === 'PUT') seen.saves.push(resource);
    });
    const statusResponse = page.waitForResponse((res) => res.url().endsWith('/api/ai/status'));
    const doc = 'writing-' + id;
    await openDoc(server, page, doc);
    await statusResponse;
    if (!options.off && status.available !== false) await page.getByTestId('ai-button').waitFor();
    return { page, seen, doc, server };
  }

  async function shot(page: Page, name: string) {
    if (!capture) return;
    mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: path.join(OUT, 'ai-writing-' + name + '.png'), animations: 'disabled' });
  }

  async function draft(page: Page) {
    await paragraphAt(page, 0);
    await slash(page);
    await generate(page);
    await phase(page, 'ready').waitFor();
  }

  async function inline(page: Page, offset = 7) {
    await paragraphAt(page, offset);
    await slash(page);
    await generate(page, DEMO_INLINE_PROMPT);
    await phase(page, 'ready').waitFor();
  }

  it('1. Opens a blank composer from slash and keeps held preview outside the editor', async () => {
    const run = hold();
    script = run.script;
    const { page, seen } = await on('blank');
    await paragraphAt(page, 0);
    await slash(page);
    await focused(card(page).getByRole('textbox', { name: 'Instruction' }));
    expect(await paragraph(page).textContent()).toBe('');
    expect(seen.runs).toEqual([]);
    expect(await card(page).innerText()).not.toMatch(/before summarising|Enter an instruction/);
    expect(await card(page).locator('option[value="summarize"]').getAttribute('aria-description'))
      .toBe('Add some document text before summarising.');
    expect(await action(page, 'Generate').isDisabled()).toBe(true);
    expect(await action(page, 'Generate').getAttribute('aria-description')).toBe('Enter an instruction.');
    await shot(page, 'composer');
    await action(page, 'Draft a step').click();
    await focused(card(page).getByRole('textbox'));
    await page.keyboard.type('access');
    expect(await card(page).getByRole('textbox').inputValue()).toBe('Draft a step about access');
    await generate(page);
    await phase(page, 'streaming').waitFor();
    expect(seen.runs).toEqual([blockBody]);
    expect(await action(page, 'Accept').count()).toBe(0);
    expect(await paragraph(page).textContent()).toBe('');
    if (reducedMotion === 'no-preference') {
      await expect.poll(() => page.getByTestId('ai-preview').textContent()).toBe(DEMO_WRITING_ANSWERS.draft.slice(0, 14));
      await shot(page, 'streaming');
    }
    run.release();
    await phase(page, 'ready').getByRole('heading', { name: 'Verify access' }).waitFor();
    expect(await card(page).locator('ol li').allTextContents()).toEqual(['Open Settings.', 'Select Sign in.']);
    expect(await paragraph(page).textContent()).toBe('');
    await shot(page, 'ready');
  });

  it('2. Accepts one heading and one numbered list and persists canonical Markdown', async () => {
    const { page, doc, server } = await on('accept');
    await draft(page);
    await action(page, 'Accept').click();
    await card(page).waitFor({ state: 'detached' });
    await focused(editor(page));
    await saved(page);
    await waitForMarkdown(server, doc, (md) => md === DEMO_WRITING_ANSWERS.draft + '\n');
    await page.reload();
    await editor(page).getByRole('heading', { name: 'Verify access', level: 2 }).waitFor();
    expect(await editor(page).locator(':scope > h2').count()).toBe(1);
    expect(await editor(page).locator(':scope > ol').count()).toBe(1);
    expect(await editor(page).locator(':scope > ol > li').allTextContents()).toEqual(['Open Settings.', 'Select Sign in.']);
  });

  it('3. Preserves both spaces and puts the caret immediately after the inserted phrase', async () => {
    const { page, seen, doc, server } = await on('cursor');
    await inline(page);
    expect(seen.runs).toEqual([{ feature: 'write', mode: 'inline', instruction: DEMO_INLINE_PROMPT,
      context: { ...blankContext, prefix: 'Select ', suffix: ' now.' } }]);
    expect(await page.getByTestId('ai-suggestion').locator('strong').textContent()).toBe('Sign in');
    await action(page, 'Accept').click();
    expect(await paragraph(page).textContent()).toBe('Select Sign in now.');
    expect(await paragraph(page).evaluate((el) => {
      const selection = getSelection()!;
      const range = document.createRange();
      range.setStart(el, 0);
      range.setEnd(selection.anchorNode!, selection.anchorOffset);
      return range.toString();
    })).toBe('Select Sign in');
    await waitForMarkdown(server, doc, (md) => md === 'Select Sign in now.\n');
  });

  it('4. Discard restores caret and baseline without saving a proposal', async () => {
    const { page, seen, doc, server } = await on('discard');
    const before = await server.getDoc(doc);
    const baseline = await editorJson(page);
    await paragraphAt(page, 0);
    await compose(page, 'hint');
    await generate(page);
    await phase(page, 'ready').waitFor();
    await action(page, 'Discard').click();
    await card(page).waitFor({ state: 'detached' });
    await focused(editor(page));
    expect(await editorJson(page)).toEqual(baseline);
    expect(await editor(page).locator('.ai-suggestion-tick').count()).toBe(0);
    expect(await page.evaluate(() => getSelection()?.isCollapsed)).toBe(true);
    expect(seen.saves).toEqual([]);
    expect(await server.getDoc(doc)).toMatchObject({ markdown: before.markdown, rev: before.rev });
  });

  it('5. Retry reuses the same payload with a fresh run and edit waits for Generate', async () => {
    const { page, seen } = await on('retry');
    await page.evaluate(() => {
      const seenMeta = window as Window & { aiWritingMeta?: string[] };
      const ids: string[] = [];
      seenMeta.aiWritingMeta = ids;
      const fetchResponse = window.fetch.bind(window);
      window.fetch = async (...args) => {
        const response = await fetchResponse(...args);
        if (response.url.endsWith('/api/ai/run')) {
          // Read the same bytes as the editor. Chromium may discard its DevTools copy
          // after the app cancels its reader on the final SSE frame.
          void response.clone().text().then((body) => {
            const firstFrame = body.split('\n')[0];
            if (!firstFrame?.startsWith('data: ')) return;
            const meta = JSON.parse(firstFrame.slice(6)) as { type: string; runId: string };
            if (meta.type === 'meta') ids.push(meta.runId);
          }).catch(() => undefined);
        }
        return response;
      };
    });
    await draft(page);
    await action(page, 'Retry').click();
    await expect.poll(() => seen.runs.length).toBe(2);
    await phase(page, 'ready').waitFor();
    expect(seen.runs).toEqual([blockBody, blockBody]);
    await expect.poll(() => page.evaluate(() =>
      new Set((window as Window & { aiWritingMeta?: string[] }).aiWritingMeta).size)).toBe(2);
    expect(await paragraph(page).textContent()).toBe('');
    await action(page, 'Edit prompt').click();
    await phase(page, 'compose').waitFor();
    expect(await card(page).getByRole('textbox').inputValue()).toBe(DEMO_WRITING_PROMPT);
    await card(page).getByRole('textbox').fill(DEMO_PREREQUISITES_PROMPT);
    expect(seen.runs).toHaveLength(2);
    await action(page, 'Generate').click();
    await phase(page, 'ready').waitFor();
    await action(page, 'Accept').click();
    expect(await editor(page).locator('h2').allTextContents()).toEqual(['Before you begin']);
    expect(await editor(page).locator('ul li').allTextContents()).toEqual(['Test account', 'Tenant name']);
    expect(seen.runs).toHaveLength(3);
  });

  it('6. Typing aborts a stream and keeps the latest local text and focus', async () => {
    const run = hold('Sign in');
    script = run.script;
    const { page, doc, server } = await on('typing');
    await paragraphAt(page, 6);
    await page.keyboard.type(' ');
    await compose(page);
    await generate(page, DEMO_INLINE_PROMPT);
    await phase(page, 'streaming').waitFor();
    if (reducedMotion === 'no-preference') await expect.poll(() => page.getByTestId('ai-preview').textContent()).toBe('Sign in');
    await paragraphAt(page, 7);
    await page.keyboard.type('Cancel');
    await phase(page, 'stale').waitFor();
    await expect.poll(() => fake.active).toBe(0);
    run.release();
    expect(await action(page, 'Accept').count()).toBe(0);
    expect(await editor(page).locator('.ai-suggestion-tick').count()).toBe(0);
    await focused(editor(page));
    await waitForMarkdown(server, doc, (md) => md === 'Choose Cancel\n');
    await page.reload();
    await editor(page).getByText('Choose Cancel', { exact: true }).waitFor();
  });

  it('7. Undo and redo isolate the whole insertion from preceding and following typing', async () => {
    const { page } = await on('undo-inline');
    await inline(page);
    await action(page, 'Accept').click();
    await page.keyboard.press('Control+z');
    expect(await paragraph(page).textContent()).toBe('Select  now.');
    await page.keyboard.press('Control+y');
    expect(await paragraph(page).textContent()).toBe('Select Sign in now.');

    const block = await on('undo-blocks');
    await draft(block.page);
    await action(block.page, 'Accept').click();
    await block.page.keyboard.type('X');
    await block.page.keyboard.press('Control+z');
    expect(await editor(block.page).locator('ol li').allTextContents()).toEqual(['Open Settings.', 'Select Sign in.']);
    await block.page.keyboard.press('Control+z');
    expect(await editor(block.page).locator('h2,ol').count()).toBe(0);
    expect(await cleanHtml(block.page)).not.toContain('/ai');

    const prior = await on('undo-prior');
    await paragraphAt(prior.page, 0);
    await prior.page.keyboard.type('Please ');
    await inline(prior.page, 14);
    await action(prior.page, 'Accept').click();
    await prior.page.keyboard.press('Control+z');
    expect(await paragraph(prior.page).textContent()).toBe('Please Select  now.');
  });

  it('8. Stop clears partial output, Retry opens a new attempt, and Escape discards it', async () => {
    const run = hold();
    script = run.script;
    const { page, seen } = await on('stop');
    await paragraphAt(page, 0);
    await compose(page);
    await generate(page);
    await phase(page, 'streaming').waitFor();
    await action(page, 'Stop').click();
    await phase(page, 'stopped').waitFor();
    await focused(action(page, 'Retry'));
    await expect.poll(() => fake.active).toBe(0);
    expect(await page.getByTestId('ai-preview').count()).toBe(0);
    await action(page, 'Retry').click();
    await phase(page, 'streaming').waitFor();
    await page.keyboard.press('Escape');
    await card(page).waitFor({ state: 'detached' });
    await expect.poll(() => fake.active).toBe(0);
    run.release();
    expect(seen.runs).toEqual([blockBody, blockBody]);
    expect(await editor(page).locator('h2,ol').count()).toBe(0);
  });

  it('9. Keeps ordinary editing and leaves Ctrl+J unhandled with AI off', async () => {
    const { page, seen, doc, server } = await on('off', { off: true });
    await paragraphAt(page, 0);
    await twoFrames(page);
    for (const name of ['ai-chip', 'ai-button', 'ai-writing-hint']) expect(await page.getByTestId(name).count()).toBe(0);
    await page.keyboard.type('/ai');
    expect(await page.getByRole('option', { name: /Write with AI/ }).count()).toBe(0);
    await page.keyboard.press('Escape');
    expect(await paragraph(page).textContent()).toBe('/ai');
    expect(await editor(page).evaluate((el) => el.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'j', ctrlKey: true, bubbles: true, cancelable: true,
    })))).toBe(true);
    await page.keyboard.type(' remains ordinary text');
    await waitForMarkdown(server, doc, (md) => md === '/ai remains ordinary text\n');
    expect(seen.runs).toEqual([]);
    expect(seen.statuses).toEqual(['GET /api/ai/status']);
  });

  it('10. Shows sign-in help and refreshes once after a terminal sign-in error', async () => {
    Object.assign(status, { available: false, reason: 'not_logged_in' });
    const { page, seen } = await on('signin');
    await page.getByTestId('ai-chip').click();
    await page.getByText('Sign in to Claude to use AI.', { exact: true }).waitFor();
    expect(await card(page).count()).toBe(0);
    Object.assign(status, { available: true, reason: 'demo' });
    await page.getByTestId('ai-chip-refresh').click();
    await page.getByTestId('ai-button').waitFor();
    await page.keyboard.press('Escape');
    script = async function* () {
      Object.assign(status, { available: false, reason: 'not_logged_in' });
      throw new AiError('not_logged_in');
    };
    await paragraphAt(page, 0);
    await compose(page);
    await generate(page);
    await card(page).getByRole('alert').filter({ hasText: 'Sign in to Claude to continue.' }).waitFor();
    await expect.poll(() => seen.statuses.filter((s) => s.startsWith('POST')).length).toBe(2);
    expect(seen.runs).toHaveLength(1);
    expect(await action(page, 'Accept').count()).toBe(0);
  });

  it('11. Distinguishes queue busy from provider rate limit and retries only on demand', async () => {
    const { page, seen } = await on('limits');
    await page.route('**/api/ai/run', (route) => route.fulfill({ status: 429, json: { error: 'busy', message: 'Busy' } }), { times: 1 });
    script = async function* () { throw new AiError('rate_limited'); };
    await paragraphAt(page, 0);
    await compose(page);
    await generate(page);
    await card(page).getByText('AI is busy. Try again shortly.', { exact: true }).waitFor();
    await action(page, 'Retry').click();
    await card(page).getByText('AI limit reached. Try later.', { exact: true }).waitFor();
    expect(await page.getByTestId('ai-preview').count()).toBe(0);
    script = undefined;
    await action(page, 'Retry').click();
    await phase(page, 'ready').waitFor();
    expect(seen.runs).toHaveLength(3);
    expect(await paragraph(page).textContent()).toBe('');
    await action(page, 'Accept').click();
    expect(await editor(page).locator('ol li').count()).toBe(2);
  });

  it('12. Clears partial on timeout, distinguishes offline and EOF, and keeps local editing', async () => {
    const run = hold(DEMO_WRITING_ANSWERS.draft, 'timeout');
    script = run.script;
    const { page, seen, doc, server } = await on('timeout');
    await paragraphAt(page, 0);
    await compose(page);
    await generate(page);
    await phase(page, 'streaming').waitFor();
    if (reducedMotion === 'no-preference') await expect.poll(() => page.getByTestId('ai-preview').textContent()).not.toBe('');
    run.release();
    await card(page).getByText('AI timed out.', { exact: true }).waitFor();
    expect(await page.getByTestId('ai-preview').count()).toBe(0);
    await focused(action(page, 'Retry'));
    await shot(page, 'error');
    await page.route('**/api/ai/run', (route) => route.abort('internetdisconnected'), { times: 1 });
    await action(page, 'Retry').click();
    await card(page).getByText('Cannot reach AI. Check connection.', { exact: true }).waitFor();
    await page.route('**/api/ai/run', (route) => route.fulfill({
      status: 200, contentType: 'text/event-stream', body: 'data: {"type":"meta","runId":"eof","provider":"fake"}\n\n',
    }), { times: 1 });
    await action(page, 'Retry').click();
    await card(page).getByText('Reply interrupted.', { exact: true }).waitFor();
    await page.context().setOffline(false);
    await twoFrames(page);
    expect(seen.runs).toHaveLength(3);
    await action(page, 'Discard').click();
    await page.keyboard.type('Local edits still save.');
    await waitForMarkdown(server, doc, (md) => md === 'Local edits still save.\n');
  });

  it('13. Rejects HTML, Markdown images, map fences and oversized results', async () => {
    const { page, seen, doc, server } = await on('unsafe');
    const before = await server.getDoc(doc);
    const imageRequests: string[] = [];
    page.on('request', (request) => {
      if (request.resourceType() === 'image' && request.url().includes('unsafe-image')) imageRequests.push(request.url());
    });
    const replies = ['<img src="/unsafe-image.png">', '![unsafe](/unsafe-image.png)', '```snapdoc-flow\n{}\n```', 'x'.repeat(3001)];
    script = async function* () { yield outcome(replies.shift()!); };
    await paragraphAt(page, 0);
    await compose(page);
    await generate(page);
    for (let i = 0; i < 4; i++) {
      await card(page).getByRole('alert').filter({ hasText: 'Cannot safely insert this reply.' }).waitFor();
      expect(await action(page, 'Accept').count()).toBe(0);
      expect(await editor(page).locator('img:not(.ProseMirror-separator),.flow-node').count()).toBe(0);
      if (i < 3) {
        await action(page, 'Retry').click();
        await expect.poll(() => seen.runs.length).toBe(i + 2);
      }
    }
    expect(imageRequests).toEqual([]);
    expect((await server.getDoc(doc)).markdown).toBe(before.markdown);
  });

  it('14. Retains all four selection actions, Original review, and selection-only POSTs', async () => {
    const { page, seen } = await on('selection');
    await selectParagraph(page);
    await page.keyboard.press('Control+j');
    const menu = page.getByRole('menu', { name: 'AI actions' });
    await menu.waitFor();
    if (width === 390) {
      for (const target of [page.getByTestId('ai-button'), ...await menu.getByRole('menuitem').all()]) {
        const box = await target.boundingBox();
        expect(box!.width).toBeGreaterThanOrEqual(44);
        expect(box!.height).toBeGreaterThanOrEqual(44);
      }
    }
    expect(await menu.getByRole('menuitem').allTextContents()).toEqual(['Rewrite', 'Shorten', 'Fix grammar', 'Turn into steps']);
    await menu.getByRole('menuitem', { name: 'Rewrite' }).click();
    await phase(page, 'ready').waitFor();
    expect(await page.getByTestId('ai-original').textContent()).toBe(DEMO_EXAMPLE);
    expect(await page.getByTestId('ai-suggestion').textContent()).toBe(DEMO_ANSWERS.rewrite);
    expect(seen.runs).toEqual([{ feature: 'rewrite', selection: DEMO_EXAMPLE }]);
    await shot(page, 'transform-review');
    await action(page, 'Accept').click();
    await page.keyboard.press('Control+z');
    expect(await paragraph(page).textContent()).toBe(DEMO_EXAMPLE);
    await selectParagraph(page);
    await page.keyboard.press('Control+j');
    await menu.getByRole('menuitem', { name: 'Turn into steps' }).click();
    await phase(page, 'ready').waitFor();
    expect(await page.getByTestId('ai-suggestion').locator('li').allTextContents()).toEqual(DEMO_ANSWERS.steps.split('\n'));
    await action(page, 'Discard').click();
    expect(await paragraph(page).textContent()).toBe(DEMO_EXAMPLE);
  });

  it('15. Supports keyboard-only compose, Stop and Accept focus, Tab and Escape', async () => {
    const run = hold();
    script = run.script;
    const { page, seen } = await on('keyboard');
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      if (await editor(page).evaluate((el) => el === document.activeElement)) break;
    }
    await focused(editor(page));
    await compose(page);
    await focused(card(page).getByRole('textbox'));
    await page.keyboard.type(DEMO_WRITING_PROMPT);
    await page.keyboard.press('Enter');
    await phase(page, 'streaming').waitFor();
    await focused(action(page, 'Stop'));
    run.release();
    await phase(page, 'ready').waitFor();
    await focused(action(page, 'Accept'));
    await page.keyboard.press('Tab');
    await focused(action(page, 'Discard'));
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
    await editor(page).getByRole('heading', { name: 'Verify access' }).waitFor();
    await page.keyboard.press('Control+z');
    await slash(page, 'Tab');
    await page.keyboard.press('Escape');
    await card(page).waitFor({ state: 'detached' });
    await focused(editor(page));
    expect(seen.runs).toHaveLength(1);
  });

  it('16. Shows static reduced-motion progress and announces only the ready result', async () => {
    const run = hold();
    script = run.script;
    const { page } = await on('reduced', { motion: 'reduce' });
    await paragraphAt(page, 0);
    await compose(page);
    await generate(page);
    await phase(page, 'streaming').waitFor();
    await card(page).getByText('Writing…', { exact: true }).waitFor();
    expect(await page.getByTestId('ai-preview').textContent()).toBe('');
    expect(await card(page).evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
    const live = page.getByTestId('ai-live');
    expect(await live.textContent()).toBe('Writing.');
    await live.evaluate((el) => {
      const tracker = new MutationObserver(() => {
        if (el.textContent?.includes('suggestion ready')) (el as HTMLElement).dataset.ready = String(Number((el as HTMLElement).dataset.ready ?? 0) + 1);
      });
      tracker.observe(el, { childList: true, characterData: true, subtree: true });
    });
    run.release();
    await phase(page, 'ready').waitFor();
    await expect.poll(() => live.getAttribute('data-ready')).toBe('1');
    await action(page, 'Accept').click();
    expect(await editor(page).locator('ol li').count()).toBe(2);
  });

  it('17. Fits the composer and ready controls in the 390 px touch viewport with keyboard', async () => {
    const { page } = await on('narrow', { narrow: true });
    await paragraphAt(page, 0);
    await page.getByTestId('ai-writing-hint').tap();
    await phase(page, 'compose').waitFor();
    await card(page).getByRole('textbox').fill(DEMO_WRITING_PROMPT);
    await page.setViewportSize({ width: 390, height: 480 });
    await twoFrames(page);
    for (const item of [card(page).getByRole('textbox'), action(page, 'Generate')]) {
      const box = await item.boundingBox();
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(480);
    }
    await action(page, 'Generate').tap();
    await phase(page, 'ready').waitFor();
    expect(await page.getByTestId('ai-scroll').evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto');
    for (const name of ['Accept', 'Discard', 'Retry', 'Edit prompt']) {
      const box = await action(page, name).boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await action(page, 'Accept').tap();
    expect(await editor(page).locator('ol li').count()).toBe(2);
  });

  it('18. Sends a deliberately selected whole summary and blocks an oversized document', async () => {
    const { page, seen } = await on('summary');
    await paragraphAt(page, 0);
    await page.keyboard.press('Enter');
    await paragraphAt(page, 0);
    await compose(page, 'toolbar');
    const input = card(page).getByRole('textbox');
    await input.fill('Private instruction');
    await action(page, 'View text').click();
    await editor(page).locator(':scope > p').last().evaluate((element) => {
      (element.parentElement as HTMLElement).focus();
      getSelection()?.collapse(element.firstChild, 2);
    });
    await twoFrames(page);
    await compose(page, 'toolbar');
    expect(await input.inputValue()).toBe('');
    expect(await page.getByTestId('ai-context').count()).toBe(0);
    expect(await input.getAttribute('placeholder')).toBe('What goes at the cursor?');
    await action(page, 'Cancel').click();
    await paragraphAt(page, 0);
    await compose(page, 'toolbar');
    await card(page).getByRole('combobox', { name: 'Writing mode' }).selectOption('summarize');
    await action(page, 'View text').click();
    expect(JSON.parse((await page.getByTestId('ai-context').textContent())!)).toEqual({ title: '', outline: [], prose: DEMO_SUMMARY_PROSE });
    await action(page, 'Generate').click();
    await phase(page, 'ready').waitFor();
    expect(seen.runs).toEqual([{ feature: 'summarize', instruction: '', context: { title: '', outline: [], prose: DEMO_SUMMARY_PROSE } }]);
    expect(await page.getByTestId('ai-suggestion').textContent()).toBe(DEMO_WRITING_ANSWERS.summary);
    await action(page, 'Accept').click();
    expect(await editor(page).locator(':scope > p').allTextContents()).toEqual([DEMO_WRITING_ANSWERS.summary, DEMO_SUMMARY_PROSE]);

    const long = await on('overflow');
    await paragraphAt(long.page, 0);
    await long.page.keyboard.press('Enter');
    await paragraphAt(long.page, 0);
    await compose(long.page, 'toolbar');
    await card(long.page).getByRole('combobox').selectOption('summarize');
    await card(long.page).getByText(/Too long for a full summary/).waitFor();
    expect(await action(long.page, 'Generate').isDisabled()).toBe(true);
    expect(long.seen.runs).toEqual([]);
  });

  it('19. Excludes image, code and map canaries and drops a late reply on navigation', async () => {
    const run = hold();
    script = run.script;
    const { page, seen, doc, server } = await on('private');
    const before = (await server.getDoc(doc)).markdown;
    const other = (await server.getDoc('writing-other')).markdown;
    await paragraphAt(page, 0);
    await page.keyboard.press('Enter');
    await paragraphAt(page, 0);
    await compose(page, 'toolbar');
    await action(page, 'View text').click();
    expect(await page.getByTestId('ai-context').textContent()).not.toMatch(/SECRET|secret-path|images\//);
    await generate(page);
    await phase(page, 'streaming').waitFor();
    expect(JSON.stringify(seen.runs)).not.toMatch(/SECRET|secret-path|images\//);
    await page.evaluate(() => { location.hash = '/doc/writing-other'; });
    await editor(page).getByText('This is the other document.', { exact: true }).waitFor();
    await expect.poll(() => fake.active).toBe(0);
    run.release();
    expect(await card(page).count()).toBe(0);
    expect((await server.getDoc(doc)).markdown).toBe(before);
    expect((await server.getDoc('writing-other')).markdown).toBe(other);
  });
});

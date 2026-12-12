/**
 * Regenerates the annotated screenshots of the in-product tour (`npm run docs:shots -w @snapdoc/server`,
 * after `npm run build`). It is a tool, NOT part of verify: it writes
 *   docs/product/10-how-snapdoc-works/images/<name>.png        the app at 1400x900, scale 1, reduced motion
 *   docs/product/10-how-snapdoc-works/edits/<name>.png.json    an EditLayer with numbered `step` callouts
 * The table of screens and callouts is the "Screenshot spec" in plans/phase75/docs-agent-rules.md.
 *
 * Each callout is placed from the target element's bounding box, read from the DOM in the same page
 * state as the screenshot (and checked again after it), just outside the element's top-left corner.
 * Only the sample documents are used; nothing is masked. Output need not be byte-identical between
 * runs, but every run writes a valid set (each layer is checked against EditLayerSchema and the
 * saved PNG's sha256 and size).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AI_HEADER, EditLayerSchema, type Box, type EditLayer, type RedactionResponse } from '@snapdoc/contracts';
import { serialize, type FlowGraph } from '@snapdoc/flow';
import { imageSize } from 'image-size';
import type { Locator, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_EXAMPLE, FakeAiAdapter } from '../../src/adapters/ai-fake.js';
import { baseline, focusBlock, putMarkdown, rememberBaselines, until } from './flow-helpers.js';
import { DOC1, DOC2, DOC3, editor, nearImage, openDoc, REPO_ROOT, SEED_DIR, startE2E, VIEWPORT, type E2E } from './harness.js';
import { frames, settleAnimations } from './motion-helpers.js';

const OUT = path.join(REPO_ROOT, 'docs', 'product', '10-how-snapdoc-works');
const IMAGES = path.join(OUT, 'images');
const EDITS = path.join(OUT, 'edits');
const BILLING = 'billing-redaction-screen.png';
const STEP_COLOR = '#6551bf';

let e2e: E2E;
const report: string[] = [];

beforeAll(async () => {
  mkdirSync(IMAGES, { recursive: true });
  mkdirSync(EDITS, { recursive: true });
  e2e = await startE2E({ ai: new FakeAiAdapter({ chunkDelayMs: 5 }) });
  await rememberBaselines(e2e);
});
afterAll(async () => {
  await e2e?.close();
  console.log(`\n[shots] ${report.length} images\n${report.join('\n')}`);
});

// ---------------------------------------------------------------------------------------------
// Page set-up and waiting
// ---------------------------------------------------------------------------------------------

/** A fresh context at 1400x900, device scale 1, reduced motion. */
async function shotPage(): Promise<Page> {
  const context = await e2e.browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  context.setDefaultTimeout(30_000);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error(`[shots] page error: ${e.message}`));
  return page;
}

async function withShotPage(fn: (page: Page) => Promise<void>): Promise<void> {
  const page = await shotPage();
  try {
    await fn(page);
  } finally {
    await page.context().close().catch(() => undefined);
  }
}

/** Reset a sample to its original text, no edits and no leftovers (through the API). */
async function resetDoc(docId: string): Promise<void> {
  await putMarkdown(e2e, docId, baseline(e2e, docId));
}

async function deleteEdit(docId: string, name: string): Promise<void> {
  const res = await fetch(`${e2e.baseUrl}/api/docs/${docId}/edits/${name}`, { method: 'DELETE' });
  if (!res.ok && res.status !== 404) throw new Error(`DELETE edit -> ${res.status}`);
}

/** Fonts loaded, visible images decoded, animations settled, two frames painted. */
async function ready(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() =>
    [...document.images].filter((i) => {
      const r = i.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
    }).every((i) => i.complete && i.naturalWidth > 0),
  );
  await page.evaluate(async () => {
    await Promise.all([...document.images].filter((i) => i.getBoundingClientRect().top < innerHeight).map((i) => i.decode().catch(() => undefined)));
  });
  await until('animations settled', async () => (await settleAnimations(page)).length === 0, 10_000);
  await frames(page, 3);
}

async function boxOf(locator: Locator): Promise<Box> {
  await locator.waitFor({ state: 'visible' });
  const b = await locator.boundingBox();
  if (!b) throw new Error('element has no bounding box');
  return { x: b.x, y: b.y, w: b.width, h: b.height };
}

/** The first of `locator` that is visible (the outline renders a second, hidden nav). */
const visibleOf = (locator: Locator): Locator => locator.locator('visible=true').first();

// ---------------------------------------------------------------------------------------------
// Callouts and files
// ---------------------------------------------------------------------------------------------

/** Where the disc goes: at the top-left corner (default), or beside/below the box where the corner would hide text. */
type Side = 'corner' | 'left' | 'right' | 'below';

interface Target {
  label: string;
  box: () => Promise<Box>;
  side?: Side;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** The step tool's own default size for an image this wide (annotate: defaultsForImage x STEP_SCALE). */
const stepSize = (imageWidth: number): number => round2(Math.max(12, Math.max(10, round2(imageWidth / 50)) * 1.6));

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Centres just outside each box (its top-left corner unless a side is given), kept inside the image, never overlapping each other. */
function placeSteps(boxes: Box[], sides: Side[], width: number, height: number, size: number): { x: number; y: number }[] {
  const r = size / 2;
  const placed: { x: number; y: number }[] = [];
  for (const [i, b] of boxes.entries()) {
    const side = sides[i] ?? 'corner';
    const rowY = b.y + Math.min(b.h / 2, r + 4);
    const at =
      side === 'left' ? { x: b.x - r - 6, y: rowY }
      : side === 'right' ? { x: b.x + b.w + r + 6, y: rowY }
      : side === 'below' ? { x: b.x + b.w / 2, y: b.y + b.h + r + 4 }
      : { x: b.x - r * 0.75, y: b.y - r * 0.75 };
    let x = clamp(at.x, r + 2, width - r - 2);
    let y = clamp(at.y, r + 2, height - r - 2);
    for (let tries = 0; tries < 40; tries++) {
      const hit = placed.find((p) => Math.hypot(p.x - x, p.y - y) < size + 6);
      if (!hit) break;
      y = clamp(hit.y + size + 8, r + 2, height - r - 2);
    }
    placed.push({ x: round2(x), y: round2(y) });
  }
  return placed;
}

function sameBox(a: Box, b: Box): boolean {
  return Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.w - b.w) <= 1 && Math.abs(a.h - b.h) <= 1;
}

/** Write `<file>` (the PNG) and `<file>.json` (its layer) for what `page` shows right now. */
async function shoot(page: Page, file: string, targets: Target[]): Promise<void> {
  await ready(page);
  const before: Box[] = [];
  for (const t of targets) before.push(await t.box());
  const png = await page.screenshot({ type: 'png' });
  for (const [i, t] of targets.entries()) {
    const after = await t.box();
    expect(sameBox(before[i]!, after), `${file}: step ${i + 1} (${t.label}) moved during the shot: ${JSON.stringify(before[i])} -> ${JSON.stringify(after)}`).toBe(true);
  }
  writeFileSync(path.join(IMAGES, file), png);

  // Everything below reads the file back: the layer describes the bytes on disk.
  const bytes = readFileSync(path.join(IMAGES, file));
  const dims = imageSize(bytes);
  expect(dims.width, `${file} width`).toBe(VIEWPORT.width);
  expect(dims.height, `${file} height`).toBe(VIEWPORT.height);
  const size = stepSize(dims.width);
  const centres = placeSteps(before, targets.map((t) => t.side ?? 'corner'), dims.width, dims.height, size);
  const layer: EditLayer = {
    schema: 1,
    source: { sha256: createHash('sha256').update(bytes).digest('hex'), width: dims.width, height: dims.height },
    crop: null,
    items: centres.map((at, i) => ({ id: `s${i + 1}`, type: 'step', at, n: i + 1, size, color: STEP_COLOR })),
  };
  EditLayerSchema.parse(layer);
  writeFileSync(path.join(EDITS, `${file}.json`), `${JSON.stringify(layer, null, 2)}\n`);

  report.push(`${file}  ${dims.width}x${dims.height}  ${bytes.length} bytes`);
  for (const [i, t] of targets.entries()) {
    const b = before[i]!;
    report.push(`  step ${i + 1}  ${t.label} (${t.side ?? 'corner'})  box x=${b.x.toFixed(1)} y=${b.y.toFixed(1)} w=${b.w.toFixed(1)} h=${b.h.toFixed(1)}  disc at (${centres[i]!.x}, ${centres[i]!.y}) size ${size}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Editor helpers
// ---------------------------------------------------------------------------------------------

/** Put the caret at the end of the editor's `index`-th top-level paragraph (through the DOM selection, which ProseMirror reads back). */
async function caretAtEndOfParagraph(page: Page, index: number): Promise<void> {
  await editor(page).focus();
  await editor(page).locator(':scope > p').nth(index).evaluate((el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let last: Text | null = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) last = n as Text;
    if (!last) throw new Error('paragraph has no text');
    window.getSelection()?.setBaseAndExtent(last, last.data.length, last, last.data.length);
  });
}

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

const savedBadge = (page: Page): Locator => page.locator('[role="status"][data-status="saved"]').first();

// ---------------------------------------------------------------------------------------------
// Image editor helpers (sample 03's billing screen)
// ---------------------------------------------------------------------------------------------

async function openAnnotator(page: Page): Promise<Locator> {
  // The screenshot is far below the fold: it is drawn (and clickable) only once scrolled near.
  const view = await nearImage(editor(page).locator(`.image-view[data-image-name="${BILLING}"]`).first());
  await view.locator('[role="button"]').first().click();
  const dialog = page.getByRole('dialog', { name: /Edit image/ });
  await dialog.locator('.konvajs-content canvas').first().waitFor({ timeout: 30_000 });
  await dialog.getByRole('button', { name: /^Blur/ }).first().waitFor();
  let previous = '';
  for (let stable = 0; stable < 2;) {
    const key = JSON.stringify(await dialog.locator('.konvajs-content').first().boundingBox());
    stable = key === previous ? stable + 1 : 0;
    previous = key;
    await frames(page, 3);
  }
  return dialog;
}

/** An image-pixel box of the open editor, in viewport pixels (stage position and scale). */
function stageBox(page: Page, box: Box): Promise<Box> {
  return page.evaluate((b: Box) => {
    const K = (window as unknown as { Konva?: { stages: { x(): number; y(): number; scaleX(): number; container(): HTMLElement }[] } }).Konva;
    const stage = K?.stages.at(-1);
    if (!stage) throw new Error('no Konva stage');
    const c = stage.container().getBoundingClientRect();
    const s = stage.scaleX();
    return { x: c.left + stage.x() + b.x * s, y: c.top + stage.y() + b.y * s, w: b.w * s, h: b.h * s };
  }, box);
}

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

// ---------------------------------------------------------------------------------------------
// The shots
// ---------------------------------------------------------------------------------------------

describe('product tour screenshots', () => {
  it('editor-slash.png: sample 01 with the slash menu open on an empty line', async () => {
    await resetDoc(DOC1);
    await withShotPage(async (page) => {
      await openDoc(e2e, page, DOC1);
      await caretAtEndOfParagraph(page, 0);
      await page.keyboard.press('Enter');
      await page.keyboard.type('/');
      const menu = page.getByTestId('slash-menu');
      await menu.waitFor({ state: 'visible' });
      // The "/" is stored; wait for it and for the badge to say Saved again.
      await until('the slash line is stored', async () => (await e2e.getDoc(DOC1)).markdown.includes('\n\n/\n'), 15_000);
      await savedBadge(page).waitFor();
      await shoot(page, 'editor-slash.png', [
        { label: 'slash menu', box: () => boxOf(menu), side: 'left' },
        { label: 'outline rail', box: () => boxOf(visibleOf(page.getByTestId('outline'))) },
        { label: 'save indicator', box: () => boxOf(savedBadge(page)), side: 'below' },
      ]);
    });
    await resetDoc(DOC1);
  });

  it('annotator.png: the screenshot editor with a rectangle, a step and a blur drawn', async () => {
    await resetDoc(DOC3);
    await deleteEdit(DOC3, BILLING);
    const original = readFileSync(path.join(SEED_DIR, '03-checkout-visual-audit', 'images', BILLING));
    const dims = imageSize(original);
    const stroke = round2(Math.max(1, dims.width / 400));
    const layer: EditLayer = {
      schema: 1,
      source: { sha256: sha256(original), width: dims.width, height: dims.height },
      crop: null,
      items: [
        // The "Credit Applied" row of the invoice table.
        { id: 'a_rect', type: 'rect', box: { x: 1566, y: 604, w: 900, h: 98 }, style: { color: '#e5484d', width: stroke } },
        // Step 1 beside that row, where the tool's own default size and colour put it.
        { id: 'a_step', type: 'step', at: { x: 1530, y: 653 }, n: 1, size: stepSize(dims.width), color: '#e5484d' },
        // The account owner's name and email, mosaic-blurred.
        { id: 'a_blur', type: 'blur', box: { x: 550, y: 281, w: 900, h: 65 }, mode: 'mosaic', block: 24 },
      ],
    };
    EditLayerSchema.parse(layer);
    const res = await fetch(`${e2e.baseUrl}/api/docs/${DOC3}/edits/${BILLING}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(layer) });
    expect(res.status, 'the seeded layer is accepted').toBe(200);

    await withShotPage(async (page) => {
      await openDoc(e2e, page, DOC3);
      const dialog = await openAnnotator(page);
      await shoot(page, 'annotator.png', [
        { label: 'tool bar', box: () => boxOf(dialog.getByRole('navigation', { name: 'Tools' })) },
        { label: 'step mark', box: () => stageBox(page, { x: 1530 - 41, y: 653 - 41, w: 82, h: 82 }) },
        { label: 'blurred area', box: () => stageBox(page, { x: 550, y: 281, w: 900, h: 65 }), side: 'left' },
      ]);
      await dialog.getByRole('button', { name: 'Done' }).click();
      await dialog.waitFor({ state: 'detached' });
    });
    await deleteEdit(DOC3, BILLING);
  });

  it('redaction.png: the same screen with redaction suggestions listed', async () => {
    await resetDoc(DOC3);
    await deleteEdit(DOC3, BILLING);
    await withShotPage(async (page) => {
      await openDoc(e2e, page, DOC3);
      const dialog = await openAnnotator(page);
      await dialog.getByRole('button', { name: 'Suggest redactions' }).click();
      const list = dialog.getByRole('list', { name: 'Suggested redactions' });
      await list.waitFor({ timeout: 90_000 });
      const res = await fetch(`${e2e.baseUrl}/api/docs/${DOC3}/images/${BILLING}/redactions`, { method: 'POST', headers: { [AI_HEADER]: '1' } });
      const body = (await res.json()) as RedactionResponse;
      const iban = body.suggestions.find((s) => s.kind === 'iban');
      if (!iban) throw new Error(`OCR found no IBAN; kinds: ${body.suggestions.map((s) => s.kind).join(', ')}`);
      await shoot(page, 'redaction.png', [
        { label: 'dashed candidate (IBAN)', box: () => stageBox(page, iban.box), side: 'left' },
        { label: 'suggestion list', box: () => boxOf(list), side: 'left' },
        { label: 'Mask all button', box: () => boxOf(dialog.getByRole('button', { name: /^Mask all \d+$/ })), side: 'left' },
      ]);
      // Nothing is masked: close without accepting any suggestion.
      await dialog.getByRole('button', { name: 'Done' }).click();
      await dialog.waitFor({ state: 'detached' });
    });
    expect(await e2e.getEdit(DOC3, BILLING), 'no mask was saved').toBeNull();
  });

  it('ai-review.png: inline AI reviewing a Rewrite of a selected sentence', async () => {
    await resetDoc(DOC1);
    await withShotPage(async (page) => {
      await openDoc(e2e, page, DOC1);
      await caretAtEndOfParagraph(page, 0);
      await page.keyboard.press('Enter');
      await page.keyboard.insertText(DEMO_EXAMPLE);
      const paragraph = editor(page).locator(':scope > p').nth(1);
      await until('the paragraph is stored', async () => (await e2e.getDoc(DOC1)).markdown.includes(DEMO_EXAMPLE), 15_000);
      await savedBadge(page).waitFor();
      await selectText(page, paragraph, DEMO_EXAMPLE);
      await page.keyboard.press('Control+J');
      await page.getByRole('menu', { name: 'AI actions' }).waitFor();
      await page.getByTestId('ai-action-rewrite').click();
      await page.locator('[data-testid="ai-card"][data-phase="ready"]').waitFor();
      await shoot(page, 'ai-review.png', [
        { label: 'proposed text', box: () => boxOf(page.getByTestId('ai-suggestion')), side: 'left' },
        { label: 'Accept', box: () => boxOf(page.getByTestId('ai-accept')), side: 'right' },
      ]);
      // Leave the paragraph as typed: discard the suggestion.
      await page.getByTestId('ai-discard').click();
      await page.getByTestId('ai-card').waitFor({ state: 'detached' });
    });
    await resetDoc(DOC1);
  });

  it('process-map.png: a snapdoc-flow process map being edited', async () => {
    const graph: FlowGraph = {
      v: 1,
      nodes: [
        { id: 'join', kind: 'start', label: 'Configure IdP', x: 100, y: 80 },
        { id: 'claims', kind: 'step', label: 'Map claims', x: 300, y: 80 },
        { id: 'ok', kind: 'decision', label: 'Pilot passed?', x: 500, y: 80 },
        { id: 'home', kind: 'end', label: 'Enforce SSO', x: 700, y: 80 },
        { id: 'retry', kind: 'step', label: 'Review claims', x: 300, y: 240 },
      ],
      edges: [
        { from: 'join', to: 'claims' },
        { from: 'claims', to: 'ok' },
        { from: 'ok', to: 'home', label: 'Yes' },
        { from: 'ok', to: 'retry', label: 'No' },
        { from: 'retry', to: 'claims' },
      ],
    };
    const markdown = `${baseline(e2e, DOC1).trimEnd()}\n\n\`\`\`snapdoc-flow\n${serialize(graph)}\n\`\`\`\n`;
    await putMarkdown(e2e, DOC1, markdown);
    await withShotPage(async (page) => {
      await openDoc(e2e, page, DOC1);
      const view = page.locator('.flow-view').first();
      await view.waitFor();
      await view.scrollIntoViewIfNeeded();
      await focusBlock(page, 'claims');
      const tools = page.getByRole('toolbar', { name: 'Map tools' });
      await tools.waitFor();
      await view.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await shoot(page, 'process-map.png', [
        { label: 'the map', box: () => boxOf(page.locator('.flow-view [data-flow-canvas]').first()), side: 'left' },
        { label: 'map tool bar', box: () => boxOf(tools), side: 'left' },
      ]);
    });
    await resetDoc(DOC1);
  });

  it('history.png: the History drawer with several versions', async () => {
    await resetDoc(DOC2);
    const base = baseline(e2e, DOC2);
    const title = base.split('\n')[0]!;
    const save = async (label: string): Promise<void> => {
      const res = await fetch(`${e2e.baseUrl}/api/docs/${DOC2}/versions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'manual', label }) });
      expect(res.ok, `version "${label}" saved`).toBe(true);
    };
    await save('Original');
    const one = `${base.trimEnd()}\n\nFailed deliveries are retried up to 8 times with exponential backoff.\n`;
    await putMarkdown(e2e, DOC2, one);
    await save('Add retry note');
    const two = one.replace(title, `${title} (reviewed)`);
    await putMarkdown(e2e, DOC2, two);
    await save('Mark as reviewed');
    const three = `${two.trimEnd()}\n\nAfter the last retry the event moves to the dead-letter queue.\n`;
    await putMarkdown(e2e, DOC2, three);
    await save('Add dead-letter note');

    await withShotPage(async (page) => {
      await openDoc(e2e, page, DOC2);
      await page.getByRole('button', { name: 'History', exact: true }).click();
      const drawer = page.getByRole('dialog', { name: 'Version history' });
      await drawer.waitFor();
      const list = drawer.getByRole('list', { name: 'Versions' });
      await list.locator('[data-version-id]').nth(3).waitFor();
      // Select an older version: its text changes and the Restore button show.
      await list.locator('[data-version-id]').nth(2).click();
      const changes = drawer.getByRole('region', { name: 'Text changes' });
      await changes.waitFor();
      await shoot(page, 'history.png', [
        { label: 'version list', box: () => boxOf(list), side: 'left' },
        { label: 'text changes (diff)', box: () => boxOf(changes), side: 'left' },
        { label: 'Restore button', box: () => boxOf(drawer.getByRole('button', { name: /Restore this version/ })), side: 'left' },
      ]);
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'detached' });
    });
    await resetDoc(DOC2);
  });

  it('export.png: the export tray after a finished PDF export', async () => {
    await resetDoc(DOC1);
    await withShotPage(async (page) => {
      await openDoc(e2e, page, DOC1);
      await page.getByTestId('export-button').click();
      const job = page.locator('[data-testid="export-job"][data-state="done"]').first();
      await job.waitFor({ timeout: 120_000 });
      const tray = page.getByTestId('export-tray');
      if ((await tray.getAttribute('data-open')) !== 'true') await page.getByTestId('export-tray-toggle').click();
      await page.locator('[data-testid="export-tray"][data-open="true"]').waitFor();
      // The "PDF ready" toast would sit over the document text; close it.
      const toast = page.getByRole('button', { name: 'Dismiss', exact: true });
      if (await toast.count()) await toast.first().click();
      await toast.first().waitFor({ state: 'detached' }).catch(() => undefined);
      await shoot(page, 'export.png', [
        { label: 'Export button', box: () => boxOf(page.getByTestId('export-button')), side: 'below' },
        { label: 'tray with the ready PDF', box: () => boxOf(tray) },
      ]);
    });
    await resetDoc(DOC1);
  });
});

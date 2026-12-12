/**
 * Records a product-use screen recording of the running app at 1280x720, at human pace, with a
 * visible cursor: write markdown with the slash menu and the outline, insert an image, annotate
 * the billing screenshot (Suggest redactions, steps, arrow, spotlight, a preset), inline AI
 * (demo adapter), version history restore and Undo, export to PDF and show the PDF's bookmarks
 * and "Page X of Y" footer.
 *
 *   npx tsx film/record-product-use.ts http://127.0.0.1:3011 film/out/raw
 *
 * The server must run with AI_ADAPTER=fake on a fresh DATA_DIR (the script expects the seeded
 * samples). Prints the path of the recorded .webm; convert it with ffmpeg (see film/README.md).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Locator, type Page } from 'playwright';

const BASE = process.argv[2] ?? 'http://127.0.0.1:3011';
const OUT = path.resolve(process.argv[3] ?? 'film/out/raw');
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const DOC = '03-checkout-visual-audit';
const SIZE = { width: 1280, height: 720 };
const INSERT_IMAGE = path.join(ROOT, 'assignment/samples/01-sso-onboarding-guide/images/workspace-security-settings.png');

/** Multiplies every pause: 1 is brisk, the default reads at a comfortable pace. */
const PACE = Number(process.env.PACE ?? 1.45);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms * PACE));

/** A drawn arrow cursor and a click ripple: headless recordings show no system cursor. */
const CURSOR_SCRIPT = `
(() => {
  const install = () => {
    if (document.getElementById('__rec_cursor')) return;
    const c = document.createElement('div');
    c.id = '__rec_cursor';
    c.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M3 2l7.5 19 2.6-7.9L21 10.5z" fill="#1c1a16" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, { position: 'fixed', left: '0', top: '0', zIndex: '2147483647', pointerEvents: 'none', transform: 'translate(-100px,-100px)', transition: 'none' });
    document.documentElement.appendChild(c);
    const ring = document.createElement('div');
    Object.assign(ring.style, { position: 'fixed', left: '0', top: '0', width: '28px', height: '28px', marginLeft: '-14px', marginTop: '-14px', borderRadius: '50%', border: '2px solid rgba(76,93,68,0.85)', zIndex: '2147483646', pointerEvents: 'none', opacity: '0' });
    document.documentElement.appendChild(ring);
    let x = -100, y = -100;
    const place = (e) => { x = e.clientX; y = e.clientY; c.style.transform = 'translate(' + (x - 3) + 'px,' + (y - 2) + 'px)'; };
    document.addEventListener('mousemove', place, true);
    document.addEventListener('pointermove', place, true);
    document.addEventListener('mousedown', (e) => {
      place(e);
      ring.style.transition = 'none';
      ring.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(0.4)';
      ring.style.opacity = '1';
      requestAnimationFrame(() => { ring.style.transition = 'transform 0.35s ease-out, opacity 0.35s ease-out'; ring.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(1.4)'; ring.style.opacity = '0'; });
    }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
})();
`;

/** A small PDF viewer page: bookmarks on the left (from the PDF's outline), rendered pages on the right. */
const VIEWER_HTML = (pdfUrl: string) => `<!doctype html>
<html><head><meta charset="utf-8"><title>Exported PDF</title>
<style>
  body { margin: 0; font: 14px Inter, system-ui, sans-serif; background: #3a3833; color: #1c1a16; display: flex; height: 100vh; overflow: hidden; }
  aside { width: 300px; background: #fbf5ef; border-right: 1px solid #c2bdb4; overflow-y: auto; padding: 14px 10px; box-sizing: border-box; }
  aside h2 { font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: #8a857e; margin: 4px 8px 10px; }
  aside a { display: block; padding: 6px 8px; border-radius: 6px; color: #1c1a16; text-decoration: none; line-height: 1.3; cursor: pointer; }
  aside a:hover, aside a.on { background: #e3efd2; color: #4c5d44; }
  main { flex: 1; overflow-y: auto; padding: 18px 0; }
  .bar { position: fixed; top: 0; left: 300px; right: 0; height: 0; }
  canvas { display: block; margin: 0 auto 18px; box-shadow: 0 2px 12px rgba(0,0,0,.4); background: #fff; }
</style></head>
<body><aside><h2>Bookmarks</h2><div id="outline"></div></aside><main id="pages"></main>
<script type="module">
  import * as pdfjs from '/__pdfjs/pdf.mjs';
  pdfjs.GlobalWorkerOptions.workerSrc = '/__pdfjs/pdf.worker.mjs';
  const doc = await pdfjs.getDocument({ url: ${JSON.stringify(pdfUrl)} }).promise;
  const main = document.getElementById('pages');
  const canvases = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 1.25 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width * 2; canvas.height = viewport.height * 2;
    canvas.style.width = viewport.width + 'px'; canvas.style.height = viewport.height + 'px';
    canvas.dataset.page = String(i);
    main.appendChild(canvas);
    canvases.push(canvas);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: page.getViewport({ scale: 2.5 }) }).promise;
  }
  const outline = (await doc.getOutline()) ?? [];
  const box = document.getElementById('outline');
  const add = async (items, depth) => {
    for (const item of items) {
      const a = document.createElement('a');
      a.textContent = item.title;
      a.style.paddingLeft = (8 + depth * 16) + 'px';
      if (depth === 0) a.style.fontWeight = '600';
      const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
      const index = dest ? await doc.getPageIndex(dest[0]) : 0;
      const top = dest && dest[3] != null ? dest[3] : null;
      a.dataset.page = String(index + 1);
      a.onclick = () => {
        document.querySelectorAll('aside a.on').forEach((x) => x.classList.remove('on'));
        a.classList.add('on');
        const canvas = canvases[index];
        const pageHeight = parseFloat(canvas.style.height);
        const offset = top == null ? 0 : pageHeight - top * 1.25;
        main.scrollTo({ top: canvas.offsetTop + Math.max(0, offset - 40), behavior: 'smooth' });
      };
      box.appendChild(a);
      await add(item.items ?? [], depth + 1);
    }
  };
  await add(outline, 0);
  document.body.dataset.ready = String(doc.numPages);
</script></body></html>`;

let last = { x: 640, y: 360 };

async function glide(page: Page, x: number, y: number, ms = 450): Promise<void> {
  const steps = Math.max(8, Math.round(ms / 16));
  const from = last;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2; // ease in-out
    await page.mouse.move(from.x + (x - from.x) * e, from.y + (y - from.y) * e);
  }
  last = { x, y };
}

async function centerOf(target: Locator): Promise<{ x: number; y: number }> {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error(`no box for ${target}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function clickOn(page: Page, target: Locator, opts: { pause?: number; clickCount?: number } = {}): Promise<void> {
  const p = await centerOf(target);
  await glide(page, p.x, p.y);
  await sleep(opts.pause ?? 180);
  await page.mouse.click(p.x, p.y, { clickCount: opts.clickCount ?? 1 });
}

async function dragOn(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await glide(page, from.x, from.y);
  await sleep(150);
  await page.mouse.down();
  const steps = 24;
  for (let i = 1; i <= steps; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
  last = to;
  await page.mouse.up();
}

const type = (page: Page, text: string, delay = 70) => page.keyboard.type(text, { delay });
const editor = (page: Page) => page.locator('.ProseMirror');

/** Put the caret at the end of a block (a paragraph or list item) through the DOM selection. */
async function caretAtEndOf(page: Page, block: Locator): Promise<void> {
  await block.evaluate((el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    const s = window.getSelection()!;
    s.removeAllRanges();
    s.addRange(r);
  });
}

/** Native 2560x1440 billing-screen coordinate to a screen point in the image editor (fit zoom, 48 px pad). */
async function stagePoint(dialog: Locator, x: number, y: number) {
  const box = (await dialog.locator('.konvajs-content').first().boundingBox())!;
  const scale = Math.min((box.width - 96) / 2560, (box.height - 96) / 1440, 1);
  return { x: box.x + (box.width - 2560 * scale) / 2 + x * scale, y: box.y + (box.height - 1440 * scale) / 2 + y * scale };
}

async function main(): Promise<void> {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: SIZE, recordVideo: { dir: OUT, size: SIZE }, deviceScaleFactor: 1 });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  await context.addInitScript(CURSOR_SCRIPT);
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on('pageerror', (e) => console.error('[page error]', e.message));
  const started = Date.now();
  const mark = (label: string) => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(6)} s  ${label}`);

  // Serve the PDF viewer and pdf.js from this script (same origin as the app, so the PDF fetch works).
  await page.route('**/__viewer**', (route) => {
    const pdf = new URL(route.request().url()).searchParams.get('pdf') ?? '';
    return route.fulfill({ contentType: 'text/html', body: VIEWER_HTML(pdf) });
  });
  await page.route('**/__pdfjs/*', (route) => {
    const name = new URL(route.request().url()).pathname.endsWith('worker.mjs') ? 'pdf.worker.min.mjs' : 'pdf.min.mjs';
    return route.fulfill({ contentType: 'text/javascript', body: readFileSync(path.join(ROOT, 'node_modules/pdfjs-dist/build', name)) });
  });

  // 1. Write markdown with the slash menu and the outline.
  await page.goto(`${BASE}/#/doc/${DOC}`);
  await editor(page).waitFor();
  await page.locator('[role="status"][data-status="saved"]').first().waitFor();
  await page.mouse.move(last.x, last.y);
  mark('open sample 03');
  await sleep(1800);
  const outline = page.getByTestId('outline');
  await clickOn(page, outline.getByRole('button', { name: '2. Payment State Machine Verification' }));
  await sleep(1200);
  await clickOn(page, outline.getByRole('button', { name: 'Redaction Sign-Off' }));
  await sleep(1000);
  const lastTask = editor(page).locator('ul[data-type="taskList"] > li').last();
  await clickOn(page, lastTask.locator('p').first());
  await caretAtEndOf(page, lastTask.locator('p').first());
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  mark('type a heading and a list');
  await type(page, '## Rollout notes');
  await sleep(500);
  await page.keyboard.press('Enter');
  await type(page, 'Ship the redacted guide to the partner team.');
  await page.keyboard.press('Enter');
  await type(page, '- Blur the billing screen before export');
  await page.keyboard.press('Enter');
  await type(page, 'Number the checkout steps');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  mark('slash menu: image');
  await type(page, '/', 120);
  await page.getByTestId('slash-menu').waitFor();
  await sleep(1300);
  await type(page, 'ima', 160);
  await sleep(700);
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Enter');
  await (await chooser).setFiles(INSERT_IMAGE);
  await editor(page).locator('.image-view[data-image-name] img').last().waitFor();
  await sleep(900);
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  mark('slash menu: table');
  await type(page, '/', 120);
  await sleep(700);
  await type(page, 'tab', 160);
  await sleep(700);
  await page.keyboard.press('Enter');
  await sleep(500);
  for (const [i, cell] of ['Step', 'Owner', 'Due', 'Redact screenshots', 'Compliance', 'Mon', 'Export PDF', 'Docs team', 'Tue'].entries()) {
    await type(page, cell, 45);
    if (i < 8) await page.keyboard.press('Tab');
  }
  await sleep(900);
  mark('outline jump');
  await clickOn(page, outline.getByRole('button', { name: 'Checkout Flow Visual Audit & Redaction Checklist' }));
  await sleep(1000);
  await clickOn(page, outline.getByRole('button', { name: 'Rollout notes' }));
  await sleep(1500);

  // 2. Annotate the billing screenshot: Suggest redactions, steps, arrow, spotlight, a preset.
  mark('open the billing screenshot');
  await clickOn(page, outline.getByRole('button', { name: '3. Sensitive Billing Record & Redaction Verification' }));
  await sleep(900);
  const billing = editor(page).locator('.image-view[data-image-name="billing-redaction-screen.png"]').first();
  await billing.scrollIntoViewIfNeeded();
  await sleep(600);
  await clickOn(page, billing.locator('[role="button"]').first());
  const dialog = page.getByRole('dialog', { name: /Edit image/ });
  await dialog.locator('.konvajs-content canvas').first().waitFor();
  await sleep(1500);
  mark('suggest redactions');
  await clickOn(page, dialog.getByRole('button', { name: 'Suggest redactions' }));
  await dialog.getByRole('list', { name: 'Suggested redactions' }).waitFor({ timeout: 90_000 });
  await sleep(2200);
  await clickOn(page, dialog.getByRole('button', { name: /^Blur all \d+$/ }));
  await sleep(1800);
  mark('step callouts, arrow, spotlight, preset');
  for (const [x, y] of [[1150, 430], [1150, 665], [1150, 1030]] as const) {
    await page.keyboard.press('n');
    const p = await stagePoint(dialog, x, y);
    await glide(page, p.x, p.y);
    await sleep(250);
    await page.mouse.click(p.x, p.y);
    await sleep(500);
  }
  await page.keyboard.press('a');
  await dragOn(page, await stagePoint(dialog, 1700, 300), await stagePoint(dialog, 1250, 420));
  await sleep(700);
  await clickOn(page, dialog.getByRole('radiogroup', { name: 'Style preset' }).getByRole('radio').nth(1));
  await sleep(1200);
  await page.keyboard.press('s');
  await dragOn(page, await stagePoint(dialog, 540, 380), await stagePoint(dialog, 1010, 720));
  await sleep(1800);
  await clickOn(page, dialog.getByRole('button', { name: 'Done' }));
  await dialog.waitFor({ state: 'detached' });
  await sleep(1500);

  // 3. Inline AI (demo adapter): paste the example paragraph, Turn into steps, Accept.
  mark('inline AI');
  await clickOn(page, page.getByTestId('ai-chip'));
  await sleep(1200);
  await clickOn(page, page.getByTestId('ai-chip-copy-example'));
  await sleep(800);
  await page.keyboard.press('Escape');
  await clickOn(page, outline.getByRole('button', { name: 'Rollout notes' }));
  await sleep(700);
  const intro = editor(page).locator('h2', { hasText: 'Rollout notes' }).locator('xpath=following-sibling::p[1]');
  await clickOn(page, intro);
  await caretAtEndOf(page, intro);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+V');
  await sleep(1000);
  const pasted = editor(page).locator('p', { hasText: 'Test the connection before inviting your team.' }).first();
  await clickOn(page, pasted, { clickCount: 3 });
  await sleep(700);
  await clickOn(page, page.getByTestId('ai-button'));
  await page.getByRole('menu', { name: 'AI actions' }).waitFor();
  await sleep(700);
  await clickOn(page, page.getByTestId('ai-action-steps'));
  await page.locator('[data-testid="ai-card"][data-phase="ready"]').waitFor();
  await sleep(2600);
  await clickOn(page, page.getByTestId('ai-accept'));
  await sleep(2000);

  // 4. Version history: restore an earlier version, then Undo.
  mark('history restore');
  await page.locator('[role="status"][data-status="saved"]').first().waitFor();
  await clickOn(page, page.getByRole('button', { name: 'History' }));
  const drawer = page.getByRole('dialog', { name: 'Version history' });
  await drawer.waitFor();
  await sleep(1200);
  const oldest = drawer.locator('[data-version-id]').last();
  await clickOn(page, oldest);
  await drawer.getByRole('region', { name: 'Text changes' }).waitFor();
  await sleep(2500);
  await clickOn(page, drawer.getByRole('button', { name: 'Restore this version' }));
  await drawer.waitFor({ state: 'detached' });
  await sleep(2500);
  mark('undo restore');
  const banner = page.getByRole('alert').filter({ hasText: 'Restored the version' });
  await clickOn(page, banner.getByRole('button', { name: 'Undo' }));
  await banner.waitFor({ state: 'detached' });
  await sleep(1800);

  // 5. Export to PDF, then show the PDF: bookmarks and the page footer.
  mark('export');
  await page.locator('[role="status"][data-status="saved"]').first().waitFor();
  await clickOn(page, page.getByTestId('export-button'));
  const row = page.locator('[data-testid="export-job"]').first();
  await row.waitFor({ state: 'attached' });
  await sleep(500);
  for (let i = 0; i < 120 && (await row.getAttribute('data-state')) !== 'done'; i++) await sleep(250);
  await sleep(1500);
  const href = await row.getByTestId('export-download').getAttribute('href');
  if (!href) throw new Error('no download link');
  await clickOn(page, row.getByTestId('export-download').first(), { pause: 400 }).catch(() => undefined);
  await sleep(600);
  mark('open the PDF');
  await page.goto(`${BASE}/__viewer?pdf=${encodeURIComponent(href)}`);
  await page.waitForSelector('body[data-ready]', { timeout: 60_000 });
  await page.mouse.move(last.x, last.y);
  await sleep(1800);
  const marks = page.locator('#outline a');
  const count = await marks.count();
  console.log(`bookmarks: ${count}`);
  for (const i of [1, 4, count - 1]) {
    await clickOn(page, marks.nth(Math.min(i, count - 1)));
    await sleep(1700);
  }
  // Show the seam between pages 3 and 4: page 3's text, its "Page 3 of N" footer, page 4's start.
  const footerPage = Math.min(3, Number(await page.locator('body').getAttribute('data-ready')) - 1);
  const shown = page.locator(`canvas[data-page="${footerPage}"]`);
  await page.locator('#pages').evaluate((el, n) => {
    const c = el.querySelector(`canvas[data-page="${n}"]`) as HTMLCanvasElement;
    el.scrollTo({ top: c.offsetTop + c.offsetHeight - el.clientHeight * 0.7, behavior: 'smooth' });
  }, footerPage);
  await sleep(1400);
  const fb = (await shown.boundingBox())!;
  await glide(page, fb.x + fb.width / 2, fb.y + fb.height - 30, 700);
  await sleep(2500);
  mark('end');

  const video = page.video();
  await context.close();
  await browser.close();
  console.log(`VIDEO ${await video!.path()}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

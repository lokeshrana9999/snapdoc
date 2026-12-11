// S2: the tall image alone (no heading) pushed down 0..39 lines; must be painted once, one page, unclipped, 250 mm tall, native pixels.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { OUT, SAMPLES, PRINT_CSS, PDF_OPTS, waitReady } from './lib.mjs';
import { readPdf } from './s2-check.mjs';

const TALL_URL = pathToFileURL(path.join(SAMPLES, '03-checkout-visual-audit', 'images', 'checkout-fullpage-tall.png')).href;
const dir = path.join(OUT, 's2', 'fig-alone');
fs.mkdirSync(dir, { recursive: true });
const css = `${PRINT_CSS}
.l { height: 15.75pt; line-height: 15.75pt; margin: 0; overflow: hidden; }
figure { margin: 0; break-inside: avoid; }
figure img { max-height: 250mm; max-width: 100%; break-inside: avoid; margin: 0; }`;

const browser = await chromium.launch();
const rows = [];
for (let n = 0; n < 40; n++) {
  const fill = Array.from({ length: n }, (_, i) => `<div class="l">FILL${String(i + 1).padStart(3, '0')}</div>`).join('');
  const file = path.join(dir, `fig-${String(n).padStart(3, '0')}.html`);
  fs.writeFileSync(file, `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${fill}<figure><img src="${TALL_URL}"></figure><p>END</p></body></html>`);
  const page = await browser.newPage();
  await page.goto(pathToFileURL(file).href);
  await waitReady(page);
  const buf = await page.pdf(PDF_OPTS);
  await page.close();
  const pages = await readPdf(buf);
  const imgs = pages.flatMap((p) => p.images.map((i) => ({ ...i, page: p.page })));
  const f = imgs.filter((i) => i.pxW === 1920 && i.pxH === 3740);
  const im = f[0];
  const ok = f.length === 1 && im.leftMm >= 15.7 && im.rightMm <= 194.3 && im.topMm >= 17.7 && im.bottomMm <= 277.3 && Math.abs(im.bottomMm - im.topMm - 250) < 0.6;
  rows.push({ n, pages: pages.length, painted: f.length, page: im?.page, top: +im?.topMm.toFixed(1), bottom: +im?.bottomMm.toFixed(1), w: +(im.rightMm - im.leftMm).toFixed(1), h: +(im.bottomMm - im.topMm).toFixed(1), ok });
}
await browser.close();
const bad = rows.filter((r) => !r.ok);
console.log(JSON.stringify({ docs: rows.length, failures: bad.map((r) => r.n), pageCounts: [...new Set(rows.map((r) => r.pages))], first: rows[0], second: rows[1], last: rows[39] }));
fs.writeFileSync(path.join(OUT, 's2-fig-alone.json'), JSON.stringify(rows, null, 1));

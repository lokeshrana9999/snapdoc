// S2: 40 torture docs per variant, each pushing headings and a tall figure down the page by one line per doc.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { OUT, SAMPLES, PRINT_CSS, PDF_OPTS, waitReady } from './lib.mjs';
import { readPdf, check } from './s2-check.mjs';

const TALL = path.join(SAMPLES, '03-checkout-visual-audit', 'images', 'checkout-fullpage-tall.png');
const TALL_URL = pathToFileURL(TALL).href;
const FIG = { w: 1920, h: 3740 };
const FIRST = 30; // filler lines in doc 0; page 1 holds ~46 lines, so the sweep crosses the page break
const COUNT = 40;
const LINE = '15.75pt'; // one body line: 10.5pt x 1.5

const VARIANTS = {
  // control: no pagination rules for headings; proves the checker can see orphans
  none: { css: '', wrap: false },
  avoid: { css: 'h2 { break-after: avoid; }', wrap: false },
  wrap: { css: '.keep { break-inside: avoid; }', wrap: true },
  // both together (what the app would ship if wrap is needed)
  both: { css: 'h2 { break-after: avoid; } .keep { break-inside: avoid; }', wrap: true },
  // harder chain: h2 -> h3 -> figure with an in-figure caption (figcaption is part of the unbreakable figure)
  chainavoid: { css: 'h2, h3 { break-after: avoid; } figcaption { margin: 1mm 0 0; }', wrap: false, chain: true },
  chainwrap: { css: '.keep { break-inside: avoid; } figcaption { margin: 1mm 0 0; }', wrap: true, chain: true },
};

const BASE_EXTRA = `
.l { height: ${LINE}; line-height: ${LINE}; margin: 0; padding: 0; overflow: hidden; }
figure { margin: 0 0 3mm; break-inside: avoid; }
figure img { margin: 0; }
/* the heading rule in PRINT_CSS covers h1-h4; the experiment controls h2 explicitly, so neutralise it here */
h1, h2, h3, h4 { break-after: auto; }
`;

function docHtml(n, variant, figMaxMm) {
  const id = String(n).padStart(3, '0');
  const fillCount = FIRST + n;
  const v = VARIANTS[variant];
  const css = `${PRINT_CSS}\n${BASE_EXTRA}\nfigure img { max-height: ${figMaxMm}mm; }\n${v.css}`;
  const fill = Array.from({ length: fillCount }, (_, i) => `<div class="l">FILL${String(i + 1).padStart(3, '0')}</div>`).join('');
  const secA = `<h2>HDGA${id} Heading A</h2><p>PARA${id} first line of the paragraph<br>second line of the paragraph<br>third line of the paragraph</p>`;
  const secB = v.chain
    ? `<h2>HDGB${id} Heading B</h2><h3>Sub heading B</h3><figure><img src="${TALL_URL}" alt="tall"><figcaption><em>CAPB${id} caption inside the figure</em></figcaption></figure>`
    : `<h2>HDGB${id} Heading B</h2><figure><img src="${TALL_URL}" alt="tall"></figure>`;
  const tail = v.chain ? '' : `<p>CAPB${id} caption after the figure</p>`;
  const body = v.wrap
    ? `${fill}<div class="keep">${secA}</div><div class="keep">${secB}</div>${tail}`
    : `${fill}${secA}${secB}${tail}`;
  return { html: `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${body}</body></html>`, fillCount };
}

export async function runVariant(browser, variant, figMaxMm) {
  const dir = path.join(OUT, 's2', `${variant}-${figMaxMm}`);
  fs.mkdirSync(dir, { recursive: true });
  const results = [];
  for (let n = 0; n < COUNT; n++) {
    const { html, fillCount } = docHtml(n, variant, figMaxMm);
    const file = path.join(dir, `doc-${String(n).padStart(3, '0')}.html`);
    fs.writeFileSync(file, html);
    const page = await browser.newPage();
    await page.goto(pathToFileURL(file).href);
    await waitReady(page);
    const buf = await page.pdf(PDF_OPTS);
    await page.close();
    fs.writeFileSync(file.replace('.html', '.pdf'), buf);
    const pages = await readPdf(buf);
    results.push(check(pages, { n, fillCount, figW: FIG.w, figH: FIG.h, figMaxMm }));
  }
  return results;
}

export function summarise(variant, figMaxMm, rs) {
  const oA = rs.filter((r) => r.orphanA).map((r) => r.n);
  const oB = rs.filter((r) => r.orphanB).map((r) => r.n);
  const clipped = rs.filter((r) => r.problems.length || r.figInside === false || r.figHeightOk === false).map((r) => r.n);
  const capSplit = rs.filter((r) => r.capSplit).map((r) => r.n);
  return {
    variant, figMaxMm, docs: rs.length,
    orphansA_headingThenParagraph: oA, orphansB_headingThenFigure: oB, figureProblems: clipped, captionLeftBehind: capSplit,
    pageCounts: [...new Set(rs.map((r) => r.pages))].sort(),
    figSize: rs[0].fig,
  };
}

if (process.argv[1] && process.argv[1].endsWith('s2-run.mjs')) {
  const specs = process.argv.slice(2).map((s) => s.split(':')).map(([v, m]) => [v, +(m || 250)]);
  const browser = await chromium.launch();
  const all = [];
  for (const [v, m] of specs) {
    const t = performance.now();
    const rs = await runVariant(browser, v, m);
    const s = summarise(v, m, rs);
    s.seconds = +((performance.now() - t) / 1000).toFixed(1);
    all.push({ summary: s, results: rs });
    console.log(JSON.stringify(s));
    fs.writeFileSync(path.join(OUT, `s2-${v}-${m}.json`), JSON.stringify({ summary: s, results: rs }, null, 1));
  }
  await browser.close();
}

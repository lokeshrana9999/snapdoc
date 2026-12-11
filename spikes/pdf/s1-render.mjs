// S1 step 1: render sample 02 to PDF three times (A, B 2 s later in a new context, C in a fresh browser process).
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { OUT, SAMPLES, htmlDoc, mdToHtml, PDF_OPTS, waitReady, sleep } from './lib.mjs';

const dir = path.join(SAMPLES, '02-webhook-delivery-runbook');
const md = fs.readFileSync(path.join(dir, 'document.md'), 'utf8');
const htmlPath = path.join(OUT, 's1-sample02.html');
fs.writeFileSync(htmlPath, htmlDoc(mdToHtml(md), undefined, dir));
// The HTML lives in out/ but <base href> points at the sample folder, so ./images/x.png resolves there.

async function render(browser, outFile) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('file:///' + htmlPath.replace(/\\/g, '/'));
  await waitReady(page);
  const t0 = performance.now();
  const buf = await page.pdf(PDF_OPTS);
  const ms = Math.round(performance.now() - t0);
  fs.writeFileSync(outFile, buf);
  await ctx.close();
  console.log(path.basename(outFile), buf.length, 'bytes', ms, 'ms');
}

const b1 = await chromium.launch();
console.log('chromium', b1.version());
await render(b1, path.join(OUT, 's1-A.pdf'));
await sleep(2000);
await render(b1, path.join(OUT, 's1-B.pdf'));
await b1.close();
await sleep(2000);
const b2 = await chromium.launch();
await render(b2, path.join(OUT, 's1-C.pdf'));
await b2.close();

// S1 extra: does the node-id drift appear in a pooled browser? Many renders, sequential and concurrent; hash after patching.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium } from 'playwright';
import { OUT, PDF_OPTS, waitReady } from './lib.mjs';
import { patchAll, patchDates } from './patchlib.mjs';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 12);
const url = 'file:///' + path.join(OUT, 's1-sample02.html').replace(/\\/g, '/');
const L = [];
const log = (...a) => { const t = a.join(' '); console.log(t); L.push(t); };

async function one(browser, reuse) {
  const ctx = reuse?.ctx ?? (await browser.newContext());
  const page = reuse?.page ?? (await ctx.newPage());
  if (!reuse) { await page.goto(url); await waitReady(page); }
  const buf = await page.pdf(PDF_OPTS);
  if (!reuse) await ctx.close();
  return buf;
}

const t0 = performance.now();
const fresh = await chromium.launch();
await fresh.close();
log(`browser launch+close: ${Math.round(performance.now() - t0)} ms`);

const browser = await chromium.launch();
const rows = [];
for (let i = 0; i < 6; i++) {
  const t = performance.now();
  const b = await one(browser);
  rows.push({ run: i + 1, mode: 'seq new ctx', raw: sha(patchDates(b).out), norm: sha(patchAll(b).out), ms: Math.round(performance.now() - t) });
}
// same page printed 3 times
const ctx = await browser.newContext();
const page = await ctx.newPage();
await page.goto(url); await waitReady(page);
for (let i = 0; i < 3; i++) {
  const b = await one(browser, { ctx, page });
  rows.push({ run: 7 + i, mode: 'same page', raw: sha(patchDates(b).out), norm: sha(patchAll(b).out), ms: 0 });
}
await ctx.close();
// 3 concurrent
const bs = await Promise.all([one(browser), one(browser), one(browser)]);
bs.forEach((b, i) => rows.push({ run: 10 + i, mode: 'concurrent x3', raw: sha(patchDates(b).out), norm: sha(patchAll(b).out), ms: 0 }));
await browser.close();
for (const r of rows) log(`${String(r.run).padStart(2)} ${r.mode.padEnd(13)} dates-only ${r.raw}  dates+ids ${r.norm}  ${r.ms ? r.ms + ' ms' : ''}`);
log(`distinct dates-only hashes: ${new Set(rows.map((r) => r.raw)).size} of ${rows.length}; distinct dates+ids hashes: ${new Set(rows.map((r) => r.norm)).size}`);

// Fresh browser per render x3
const fr = [];
for (let i = 0; i < 3; i++) {
  const b = await chromium.launch();
  const buf = await one(b);
  await b.close();
  fr.push(sha(patchDates(buf).out));
}
log(`fresh process x3, dates-only hashes: ${fr.join(' ')} (distinct ${new Set(fr).size})`);
fs.writeFileSync(path.join(OUT, 's1-pool.txt'), L.join('\n'));

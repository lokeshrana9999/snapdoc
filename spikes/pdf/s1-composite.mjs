// S1 extra: cost of compositing a 3840x2160 PNG in a Chromium page (draw + annotations + mosaic + toBlob), vs Node @napi-rs/canvas.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { OUT, SAMPLES } from './lib.mjs';

const run = promisify(execFile);
const srcPath = path.join(SAMPLES, '02-webhook-delivery-runbook', 'images', 'delivery-logs-4k.png');
const png = fs.readFileSync(srcPath);
const L = [];
const log = (...a) => { const t = a.join(' '); console.log(t); L.push(t); };

// Working-set total of all headless-shell processes, MB (shared pages are counted per process, so this over-estimates).
async function rssMB() {
  const names = ['chrome-headless-shell.exe']; // not chrome.exe: that would count the user's own Chrome
  let total = 0;
  for (const n of names) {
    try {
      const { stdout } = await run('tasklist', ['/FO', 'CSV', '/NH', '/FI', `IMAGENAME eq ${n}`]);
      for (const line of stdout.split(/\r?\n/)) {
        const m = line.match(/"([\d,\.]+) K"\s*$/);
        if (m) total += parseInt(m[1].replace(/[,\.]/g, ''), 10) / 1024;
      }
    } catch { /* none */ }
  }
  return Math.round(total);
}

function pctl(a, p) { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; }

const browser = await chromium.launch({ args: ['--enable-precise-memory-info'] });
const ctx = await browser.newContext();
const page = await ctx.newPage();
await page.goto('about:blank');
const dataUrl = 'data:image/png;base64,' + png.toString('base64');

const inPage = async (dataUrl) =>
  page.evaluate(async (u) => {
    const t = {};
    const heap = () => (performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0);
    const h0 = heap();
    let t0 = performance.now();
    const blob0 = await (await fetch(u)).blob();
    const bmp = await createImageBitmap(blob0);
    t.decode = performance.now() - t0;
    t0 = performance.now();
    const cv = document.createElement('canvas');
    cv.width = bmp.width; cv.height = bmp.height;
    const cx = cv.getContext('2d');
    cx.drawImage(bmp, 0, 0);
    t.draw = performance.now() - t0;
    t0 = performance.now();
    // annotations: rect, text, and a mosaic (24 px blocks) over a 1200x600 region
    cx.strokeStyle = '#e11'; cx.lineWidth = 8; cx.strokeRect(200, 200, 1400, 500);
    cx.fillStyle = '#e11'; cx.font = '64px sans-serif'; cx.fillText('Check this', 220, 180);
    const rx = 1800, ry = 600, rw = 1200, rh = 600, bs = 24;
    const id = cx.getImageData(rx, ry, rw, rh);
    for (let by = 0; by < rh; by += bs) for (let bx = 0; bx < rw; bx += bs) {
      const i = ((by * rw) + bx) * 4;
      cx.fillStyle = `rgb(${id.data[i]},${id.data[i + 1]},${id.data[i + 2]})`;
      cx.fillRect(rx + bx, ry + by, bs, bs);
    }
    t.annotate = performance.now() - t0;
    t0 = performance.now();
    const out = await new Promise((r) => cv.toBlob(r, 'image/png'));
    t.toBlob = performance.now() - t0;
    t.total = t.decode + t.draw + t.annotate + t.toBlob;
    t.outBytes = out.size;
    t.heapDeltaMB = heap() - h0;
    bmp.close();
    return t;
  }, dataUrl);

const base = await rssMB();
log(`idle browser working set (all headless processes): ${base} MB`);
const rows = [];
let peak = 0;
for (let i = 0; i < 6; i++) {
  let stop = false;
  const poll = (async () => { while (!stop) { peak = Math.max(peak, await rssMB()); } })();
  const t = await inPage(dataUrl);
  stop = true; await poll;
  rows.push(t);
  log(`run ${i + 1}${i === 0 ? ' (cold)' : ''}: decode ${t.decode.toFixed(0)} ms, drawImage ${t.draw.toFixed(0)}, annotate+mosaic ${t.annotate.toFixed(0)}, toBlob ${t.toBlob.toFixed(0)}, total ${t.total.toFixed(0)} ms, out ${(t.outBytes / 1024).toFixed(0)} KB, JS heap +${t.heapDeltaMB.toFixed(1)} MB`);
}
const warm = rows.slice(1).map((r) => r.total);
log(`warm total ms: median ${pctl(warm, 0.5).toFixed(0)}, p95 ${pctl(warm, 0.95).toFixed(0)}, min ${Math.min(...warm).toFixed(0)}, max ${Math.max(...warm).toFixed(0)}`);
await new Promise((r) => setTimeout(r, 500));
const after = await rssMB();
log(`working set: idle ${base} MB, peak during compositing ${peak} MB, after ${after} MB`);
await browser.close();

// Node comparison
const nrows = [];
for (let i = 0; i < 6; i++) {
  const rss0 = process.memoryUsage().rss / 1048576;
  let t0 = performance.now();
  const img = await loadImage(png);
  const cv = createCanvas(img.width, img.height);
  const c = cv.getContext('2d');
  c.drawImage(img, 0, 0);
  const t1 = performance.now();
  c.strokeStyle = '#e11'; c.lineWidth = 8; c.strokeRect(200, 200, 1400, 500);
  const id = c.getImageData(1800, 600, 1200, 600);
  for (let by = 0; by < 600; by += 24) for (let bx = 0; bx < 1200; bx += 24) {
    const k = (by * 1200 + bx) * 4;
    c.fillStyle = `rgb(${id.data[k]},${id.data[k + 1]},${id.data[k + 2]})`;
    c.fillRect(1800 + bx, 600 + by, 24, 24);
  }
  const t2 = performance.now();
  const out = cv.toBuffer('image/png');
  const t3 = performance.now();
  nrows.push({ load: t1 - t0, ann: t2 - t1, enc: t3 - t2, total: t3 - t0, kb: out.length / 1024, rss: process.memoryUsage().rss / 1048576 - rss0 });
}
const nw = nrows.slice(1);
log(`node @napi-rs/canvas 1.2.1 (warm runs): load+draw median ${pctl(nw.map((r) => r.load), 0.5).toFixed(0)} ms, annotate ${pctl(nw.map((r) => r.ann), 0.5).toFixed(0)} ms, PNG encode ${pctl(nw.map((r) => r.enc), 0.5).toFixed(0)} ms, total median ${pctl(nw.map((r) => r.total), 0.5).toFixed(0)} ms, out ${nrows[1].kb.toFixed(0)} KB, process RSS now ${(process.memoryUsage().rss / 1048576).toFixed(0)} MB`);
fs.writeFileSync(path.join(OUT, 's1-composite.txt'), L.join('\n'));

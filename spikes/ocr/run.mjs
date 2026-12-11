// S4: tesseract.js OCR spike. Finds IBAN / PAN / key-like strings with bounding boxes.
// Usage: node run.mjs [--scale 2] [--image <path>]
import { createWorker } from 'tesseract.js';
import { createRequire } from 'node:module';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const eng = require('@tesseract.js-data/eng');
const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, 'out');
fs.mkdirSync(outDir, { recursive: true });
const cacheDir = path.join(outDir, 'cache');
fs.mkdirSync(cacheDir, { recursive: true });

const args = process.argv.slice(2);
const argVal = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const scales = argVal('--scales', '1,2').split(',').map(Number);
const imagePath = path.resolve(
  here,
  argVal('--image', '../../assignment/samples/03-checkout-visual-audit/images/billing-redaction-screen.png'),
);

const PATTERNS = {
  iban: /[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?/,
  pan: /[A-Z]{5}[0-9]{4}[A-Z]/,
  key: /[a-z]+_secret_[A-Za-z0-9_]+/,
};
const EXPECT = { iban: /^DE89 ?3704/, pan: /AABCN4821K/, key: /^erp_secret_/ };

function matchLine(line) {
  // Join words with single spaces, remember char offsets of each word.
  let text = '';
  const spans = [];
  for (const w of line.words) {
    if (text) text += ' ';
    spans.push({ start: text.length, end: text.length + w.text.length, w });
    text += w.text;
  }
  const hits = [];
  for (const [name, re] of Object.entries(PATTERNS)) {
    const g = new RegExp(re.source, 'g');
    let m;
    while ((m = g.exec(text))) {
      const s = m.index;
      const e = m.index + m[0].length;
      const ws = spans.filter((sp) => sp.start < e && sp.end > s).map((sp) => sp.w);
      if (!ws.length) continue;
      const bbox = {
        x0: Math.min(...ws.map((w) => w.bbox.x0)),
        y0: Math.min(...ws.map((w) => w.bbox.y0)),
        x1: Math.max(...ws.map((w) => w.bbox.x1)),
        y1: Math.max(...ws.map((w) => w.bbox.y1)),
      };
      hits.push({ kind: name, text: m[0], bbox, lineText: text });
    }
  }
  return hits;
}

async function runOnce(scale, worker, workerMs) {
  let input = imagePath;
  let w0;
  let h0;
  const img = await loadImage(imagePath);
  w0 = img.width;
  h0 = img.height;
  if (scale !== 1) {
    const c = createCanvas(w0 * scale, h0 * scale);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w0 * scale, h0 * scale);
    input = c.toBuffer('image/png');
  }
  const t0 = performance.now();
  const { data } = await worker.recognize(input, {}, { blocks: true });
  const recognizeMs = performance.now() - t0;

  const lines = [];
  for (const b of data.blocks ?? [])
    for (const p of b.paragraphs ?? []) for (const l of p.lines ?? []) lines.push(l);
  const hits = [];
  for (const l of lines) hits.push(...matchLine(l));
  // normalise boxes to native pixels
  for (const h of hits) {
    h.bbox = {
      x0: Math.round(h.bbox.x0 / scale),
      y0: Math.round(h.bbox.y0 / scale),
      x1: Math.round(h.bbox.x1 / scale),
      y1: Math.round(h.bbox.y1 / scale),
    };
  }
  const found = {};
  for (const [k, ex] of Object.entries(EXPECT)) {
    found[k] = hits.find((h) => h.kind === k && ex.test(h.text)) ?? null;
  }
  const count = Object.values(found).filter(Boolean).length;

  // debug image (drawn on the native image)
  const dc = createCanvas(w0, h0);
  const dctx = dc.getContext('2d');
  dctx.drawImage(img, 0, 0);
  dctx.lineWidth = 4;
  dctx.font = 'bold 28px sans-serif';
  const colors = { iban: '#ff0000', pan: '#0080ff', key: '#00b000' };
  for (const [k, h] of Object.entries(found)) {
    if (!h) continue;
    const pad = 4;
    dctx.strokeStyle = colors[k];
    dctx.fillStyle = colors[k];
    dctx.strokeRect(h.bbox.x0 - pad, h.bbox.y0 - pad, h.bbox.x1 - h.bbox.x0 + 2 * pad, h.bbox.y1 - h.bbox.y0 + 2 * pad);
    dctx.fillText(k, h.bbox.x0, Math.max(30, h.bbox.y0 - 10));
  }
  const debugPath = path.join(outDir, `debug-${scale}x.png`);
  fs.writeFileSync(debugPath, dc.toBuffer('image/png'));
  fs.writeFileSync(
    path.join(outDir, `lines-${scale}x.txt`),
    lines.map((l) => `${l.words.map((w) => w.text).join(' ')}`).join('\n'),
  );

  return { scale, size: [w0, h0], workerMs, recognizeMs, count, found, debugPath, lineCount: lines.length };
}

const cpus = os.cpus();
const env = {
  node: process.version,
  platform: `${process.platform} ${os.release()}`,
  cpuModel: cpus[0]?.model,
  cpuThreads: cpus.length,
  tesseractLangPath: eng.langPath,
};
console.log('env', env);

const t0 = performance.now();
const worker = await createWorker('eng', 1, {
  langPath: eng.langPath,
  gzip: eng.gzip,
  cachePath: cacheDir,
  cacheMethod: 'write',
});
const workerMs = performance.now() - t0;
console.log(`worker created in ${workerMs.toFixed(0)} ms`);

const results = [];
for (const s of scales) {
  const r = await runOnce(s, worker, workerMs);
  results.push(r);
  console.log(`scale ${s}x: ${r.count}/3 in ${r.recognizeMs.toFixed(0)} ms (lines: ${r.lineCount})`);
  for (const [k, h] of Object.entries(r.found)) console.log('  ', k, h ? `${JSON.stringify(h.text)} ${JSON.stringify(h.bbox)}` : 'NOT FOUND');
  if (r.count === 3 && r.recognizeMs < 8000 && !args.includes('--all')) break;
}
await worker.terminate();
fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({ env, results }, null, 2));

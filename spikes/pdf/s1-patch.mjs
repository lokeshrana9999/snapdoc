// S1 step 3: in-place patch of dates (+ optional node-id renumber), prove identity and non-corruption, extract images.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { OUT, SAMPLES } from './lib.mjs';
import { report, objectIndex } from './s1-diff.mjs';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const FIXED = "D:20260101000000+00'00'"; // 23 chars, same as Chromium's output

// 1. date patch, same byte length
export function patchDates(buf) {
  const s = buf.toString('latin1');
  const out = Buffer.from(buf);
  let n = 0;
  const re = /\/(CreationDate|ModDate) \((D:\d{14}[+\-Z][^)]*)\)/g;
  let m;
  while ((m = re.exec(s))) {
    if (m[2].length !== FIXED.length) throw new Error('unexpected date width ' + m[2]);
    const off = m.index + m[0].indexOf('(') + 1;
    out.write(FIXED, off, 'latin1');
    n++;
  }
  return { out, n };
}

// 2. renumber (nodeNNNNNNNN) ids by rank, same width, order-preserving
export function renumberNodeIds(buf) {
  const s = buf.toString('latin1');
  const ids = [...new Set([...s.matchAll(/\(node(\d{8})\)/g)].map((m) => m[1]))].sort();
  const map = new Map(ids.map((id, i) => [id, String(i + 1).padStart(8, '0')]));
  const out = Buffer.from(buf);
  let n = 0;
  for (const m of s.matchAll(/\(node(\d{8})\)/g)) {
    out.write(map.get(m[1]), m.index + 5, 'latin1');
    n++;
  }
  return { out, n, distinct: ids.length };
}

function patchAll(buf) {
  const d = patchDates(buf);
  const r = renumberNodeIds(d.out);
  return { out: r.out, dates: d.n, ids: r.n, distinctIds: r.distinct };
}

const L = [];
const log = (...a) => { const t = a.join(' '); console.log(t); L.push(t); };

const A = fs.readFileSync(path.join(OUT, 's1-A.pdf'));
const B = fs.readFileSync(path.join(OUT, 's1-B.pdf'));
const C = fs.readFileSync(path.join(OUT, 's1-C.pdf'));

// date-only patch
const dA = patchDates(A), dB = patchDates(B), dC = patchDates(C);
log(`date patch: A ${dA.n} fields, B ${dB.n}, C ${dC.n}; length preserved: ${dA.out.length === A.length}`);
fs.writeFileSync(path.join(OUT, 's1-A.dates.pdf'), dA.out);
fs.writeFileSync(path.join(OUT, 's1-B.dates.pdf'), dB.out);
fs.writeFileSync(path.join(OUT, 's1-C.dates.pdf'), dC.out);
log(`sha256 A.dates ${sha(dA.out).slice(0, 16)}  B.dates ${sha(dB.out).slice(0, 16)}  C.dates ${sha(dC.out).slice(0, 16)}`);
log(`dates-only: A==C ${sha(dA.out) === sha(dC.out)} (different browser process), A==B ${sha(dA.out) === sha(dB.out)} (same browser, 2nd render)`);
const lines = report(path.join(OUT, 's1-A.dates.pdf'), path.join(OUT, 's1-B.dates.pdf')).split('\n');
log('A.dates vs B.dates residual: ' + lines.slice(0, 2).join(' | '));

// date + node-id normalisation
const pA = patchAll(A), pB = patchAll(B), pC = patchAll(C);
log(`date+id patch: A (${pA.dates} dates, ${pA.ids} id tokens, ${pA.distinctIds} distinct), B (${pB.ids}/${pB.distinctIds}), C (${pC.ids}/${pC.distinctIds})`);
fs.writeFileSync(path.join(OUT, 's1-A.patched.pdf'), pA.out);
fs.writeFileSync(path.join(OUT, 's1-B.patched.pdf'), pB.out);
fs.writeFileSync(path.join(OUT, 's1-C.patched.pdf'), pC.out);
log(`sha256 A.patched ${sha(pA.out)}`);
log(`sha256 B.patched ${sha(pB.out)}`);
log(`sha256 C.patched ${sha(pC.out)}`);
log(`date+id patched: A==B ${sha(pA.out) === sha(pB.out)}, A==C ${sha(pA.out) === sha(pC.out)}, byte-identical ${Buffer.compare(pA.out, pB.out) === 0}`);

// 3. reopen with pdfjs
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
async function openAndExtract(file, label) {
  const data = new Uint8Array(fs.readFileSync(file));
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true, verbosity: 0 }).promise;
  let text = '';
  for (let p = 1; p <= doc.numPages; p++) {
    const pg = await doc.getPage(p);
    const tc = await pg.getTextContent();
    text += tc.items.map((i) => i.str).join(' ') + '\n';
  }
  const outline = await doc.getOutline();
  const meta = await doc.getMetadata();
  log(`pdfjs ${label}: pages=${doc.numPages} chars=${text.length} outline=${outline ? outline.length + ' top-level' : 'none'} CreationDate=${meta.info.CreationDate}`);
  return { doc, text };
}
const oA = await openAndExtract(path.join(OUT, 's1-A.patched.pdf'), 'A.patched');
const oB = await openAndExtract(path.join(OUT, 's1-B.patched.pdf'), 'B.patched');
const oOrig = await openAndExtract(path.join(OUT, 's1-A.pdf'), 'A.original');
log(`text identical patched-vs-original: ${oA.text === oOrig.text}`);
for (const needle of ['Webhook Delivery', 'End-to-End Delivery Architecture', 'Event Envelope Schema', 'HMAC-SHA256']) {
  log(`  text contains "${needle}": ${oA.text.includes(needle)}`);
}
// struct tree sanity via pdfjs
const pg1 = await oA.doc.getPage(1);
const st = await pg1.getStructTree();
log(`struct tree on page 1: ${st ? 'present, root role ' + st.role + ', ' + (st.children || []).length + ' children' : 'absent'}`);

// 4. image objects: raw parse
const idx = objectIndex(pA.out);
const imgs = [];
for (let i = 0; i < idx.idx.length; i++) {
  const o = idx.idx[i];
  const end = i + 1 < idx.idx.length ? idx.idx[i + 1].start : idx.s.length;
  const body = idx.s.slice(o.start, end);
  if (!/\/Subtype\s*\/Image/.test(body)) continue;
  const dictEnd = body.indexOf('stream');
  const dict = body.slice(0, dictEnd).replace(/\s+/g, ' ');
  const w = +(dict.match(/\/Width (\d+)/) || [])[1], h = +(dict.match(/\/Height (\d+)/) || [])[1];
  const filter = (dict.match(/\/Filter\s*\/?\[?\s*\/?(\w+)/) || [])[1];
  const sm = (dict.match(/\/SMask (\d+) 0 R/) || [])[1];
  const sStart = o.start + body.indexOf('stream') + 6 + (body[body.indexOf('stream') + 6] === '\r' ? 2 : 1);
  const len = +(dict.match(/\/Length (\d+)/) || [])[1];
  imgs.push({ num: o.num, w, h, filter, smask: sm, sStart, len, dict: dict.slice(0, 200) });
}
log('raw image XObjects (' + imgs.length + '):');
for (const im of imgs) log(`  obj ${im.num}: ${im.w}x${im.h} filter=${im.filter} smask=${im.smask || '-'} streamBytes=${im.len}`);

// 5. compare 3840x2160 stream with source PNG pixels
const src = path.join(SAMPLES, '02-webhook-delivery-runbook', 'images', 'delivery-logs-4k.png');
const png = await loadImage(src);
log(`source delivery-logs-4k.png natural size ${png.width}x${png.height}`);
const big = imgs.find((i) => i.w === 3840 && i.h === 2160);
if (big) {
  const raw = zlib.inflateSync(pA.out.subarray(big.sStart, big.sStart + big.len));
  const cv = createCanvas(png.width, png.height);
  const cx = cv.getContext('2d');
  cx.drawImage(png, 0, 0);
  const rgba = cx.getImageData(0, 0, png.width, png.height).data;
  let diff = 0, maxd = 0;
  for (let p = 0, q = 0; p < rgba.length; p += 4, q += 3) {
    for (let c = 0; c < 3; c++) { const d = Math.abs(rgba[p + c] - raw[q + c]); if (d) { diff++; if (d > maxd) maxd = d; } }
  }
  log(`inflated stream ${raw.length} B (expected ${3840 * 2160 * 3} for RGB8); channel mismatches vs source PNG: ${diff}, max delta ${maxd}`);
} else log('NO 3840x2160 image XObject found');

// 6. pdfjs operator list route
const OPS = pdfjs.OPS;
const found = [];
for (let p = 1; p <= oA.doc.numPages; p++) {
  const pg = await oA.doc.getPage(p);
  const ol = await pg.getOperatorList();
  for (let i = 0; i < ol.fnArray.length; i++) {
    if (ol.fnArray[i] === OPS.paintImageXObject) {
      const name = ol.argsArray[i][0];
      const img = await new Promise((res) => pg.objs.get(name, res));
      found.push({ page: p, name, w: img.width, h: img.height });
    }
  }
}
log('pdfjs operator list images: ' + found.map((f) => `p${f.page} ${f.w}x${f.h}`).join(', '));

fs.writeFileSync(path.join(OUT, 's1-patch.txt'), L.join('\n'));

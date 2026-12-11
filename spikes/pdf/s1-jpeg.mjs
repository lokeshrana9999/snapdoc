// S1 extra: is the unedited JPEG embedded as the original bytes?
import fs from 'node:fs';
import path from 'node:path';
import { OUT, SAMPLES } from './lib.mjs';
import { objectIndex } from './s1-diff.mjs';

const pdf = fs.readFileSync(path.join(OUT, 's1-A.pdf'));
const jpg = fs.readFileSync(path.join(SAMPLES, '02-webhook-delivery-runbook', 'images', 'incident-alert-timeline.jpg'));
const { s, idx } = objectIndex(pdf);
for (let i = 0; i < idx.length; i++) {
  const o = idx[i];
  const end = i + 1 < idx.length ? idx[i + 1].start : s.length;
  const body = s.slice(o.start, end);
  if (!/\/Filter\s*\/DCTDecode/.test(body)) continue;
  const len = +body.match(/\/Length (\d+)/)[1];
  const k = body.indexOf('stream');
  const start = o.start + k + 6 + (body[k + 6] === '\r' ? 2 : 1);
  const emb = pdf.subarray(start, start + len);
  console.log(`obj ${o.num}: DCT stream ${len} B; source jpg ${jpg.length} B; byte-identical: ${Buffer.compare(emb, jpg) === 0}`);
}

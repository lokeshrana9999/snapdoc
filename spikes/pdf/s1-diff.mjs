// S1 step 2: byte-diff two PDFs, classify each differing range by enclosing PDF object.
import fs from 'node:fs';
import path from 'node:path';
import { OUT } from './lib.mjs';

export function objectIndex(buf) {
  const s = buf.toString('latin1');
  const idx = [];
  const re = /(?:^|[\r\n])(\d+) (\d+) obj\b/g;
  let m;
  while ((m = re.exec(s))) {
    const start = m.index + (m[0][0] === '\r' || m[0][0] === '\n' ? 1 : 0);
    idx.push({ start, num: +m[1], gen: +m[2] });
  }
  return { s, idx };
}

export function diffRanges(a, b) {
  const ranges = [];
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n) {
    if (a[i] !== b[i]) {
      let j = i;
      while (j < n && a[j] !== b[j]) j++;
      ranges.push([i, j]); // [start, end)
      i = j;
    } else i++;
  }
  return ranges;
}

function locate(index, off) {
  const { s, idx } = index;
  let lo = 0, hi = idx.length - 1, hit = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (idx[mid].start <= off) { hit = idx[mid]; lo = mid + 1; } else hi = mid - 1;
  }
  if (!hit) return { where: 'header', ctx: s.slice(0, 40) };
  const next = idx.find((o) => o.start > hit.start);
  const end = next ? next.start : s.length;
  const body = s.slice(hit.start, end);
  const kind = (body.match(/\/Type\s*\/(\w+)/) || [, null])[1];
  const stream = body.indexOf('stream');
  const inStream = stream >= 0 && off - hit.start > stream;
  return { where: `obj ${hit.num}`, kind, inStream, dict: body.slice(0, Math.min(body.length, 160)).replace(/\s+/g, ' ') };
}

export function report(aPath, bPath) {
  const a = fs.readFileSync(aPath), b = fs.readFileSync(bPath);
  const out = [];
  out.push(`${path.basename(aPath)} (${a.length} B) vs ${path.basename(bPath)} (${b.length} B): ${a.length === b.length ? 'same length' : 'LENGTH DIFFERS'}`);
  const ranges = diffRanges(a, b);
  const total = ranges.reduce((t, [x, y]) => t + (y - x), 0);
  out.push(`${ranges.length} differing range(s), ${total} differing byte(s)`);
  const ia = objectIndex(a);
  const tail = ia.s.lastIndexOf('trailer');
  for (const [x, y] of ranges) {
    const loc = x >= tail ? { where: 'trailer', ctx: ia.s.slice(Math.max(tail, x - 40), y + 20) } : locate(ia, x);
    const A = a.subarray(x, y).toString('latin1'), B = b.subarray(x, y).toString('latin1');
    const ctxA = ia.s.slice(Math.max(0, x - 30), x);
    out.push(`  [${x}..${y}) len ${y - x}  ${loc.where}${loc.kind ? ' /Type /' + loc.kind : ''}${loc.inStream ? ' (inside stream)' : ''}`);
    out.push(`     before: ${JSON.stringify(ctxA)}`);
    out.push(`     A: ${JSON.stringify(A)}`);
    out.push(`     B: ${JSON.stringify(B)}`);
    if (loc.dict) out.push(`     obj head: ${loc.dict}`);
  }
  return out.join('\n');
}

if (process.argv[1] && process.argv[1].endsWith('s1-diff.mjs')) {
  const text = [report(path.join(OUT, 's1-A.pdf'), path.join(OUT, 's1-B.pdf')), '', report(path.join(OUT, 's1-A.pdf'), path.join(OUT, 's1-C.pdf'))].join('\n');
  fs.writeFileSync(path.join(OUT, 's1-diff.txt'), text);
  console.log(text);
}

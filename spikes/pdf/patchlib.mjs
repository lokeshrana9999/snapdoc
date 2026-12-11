// In-place PDF normalisation used by S1: same byte length, xref offsets stay valid.
export const FIXED = "D:20260101000000+00'00'"; // 23 chars, same width as Chromium's output

export function patchDates(buf, fixed = FIXED) {
  const s = buf.toString('latin1');
  const out = Buffer.from(buf);
  let n = 0;
  const re = /\/(CreationDate|ModDate) \((D:\d{14}[+\-Z][^)]*)\)/g;
  let m;
  while ((m = re.exec(s))) {
    if (m[2].length !== fixed.length) throw new Error('unexpected date width ' + m[2]);
    out.write(fixed, m.index + m[0].indexOf('(') + 1, 'latin1');
    n++;
  }
  return { out, n };
}

// Renumber the 8-digit tag-tree ids "(node00000154)" by rank (order-preserving, same width).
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

export function patchAll(buf) {
  const d = patchDates(buf);
  const r = renumberNodeIds(d.out);
  return { out: r.out, dates: d.n, ids: r.n, distinctIds: r.distinct };
}

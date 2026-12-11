// S2 first checker: reads an exported PDF with pdfjs (text positions + image placements) and reports pagination problems.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const PT_PER_MM = 72 / 25.4;
export const BOX = { left: 16 * PT_PER_MM, right: (210 - 16) * PT_PER_MM, topMm: 18, bottomMm: 20 }; // A4 portrait, plan section 5

function mul(m, n) {
  // PDF matrices [a b c d e f]; result = m x n applied as m first, then n (pdf.js transform arg order: new CTM = m * CTM)
  return [
    m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

export async function readPdf(buf) {
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, verbosity: 0 });
  const doc = await task.promise;
  const OPS = pdfjs.OPS;
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const pg = await doc.getPage(p);
    const [, , w, h] = pg.view;
    const tc = await pg.getTextContent();
    // y measured from the top of the page, in mm
    const texts = tc.items.filter((i) => i.str && i.str.trim()).map((i) => ({
      str: i.str, xMm: i.transform[4] / PT_PER_MM, yTopMm: (h - i.transform[5]) / PT_PER_MM, hMm: i.height / PT_PER_MM,
    }));
    const ol = await pg.getOperatorList();
    const images = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    for (let i = 0; i < ol.fnArray.length; i++) {
      const fn = ol.fnArray[i], args = ol.argsArray[i];
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() || ctm;
      else if (fn === OPS.transform) ctm = mul(args, ctm);
      else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
        const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => [ctm[0] * u + ctm[2] * v + ctm[4], ctm[1] * u + ctm[3] * v + ctm[5]]);
        const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
        let pxW = null, pxH = null;
        if (fn === OPS.paintImageXObject) {
          const img = await new Promise((res) => pg.objs.get(args[0], res));
          pxW = img.width; pxH = img.height;
        }
        images.push({
          pxW, pxH,
          leftMm: Math.min(...xs) / PT_PER_MM, rightMm: Math.max(...xs) / PT_PER_MM,
          topMm: (h - Math.max(...ys)) / PT_PER_MM, bottomMm: (h - Math.min(...ys)) / PT_PER_MM,
        });
      }
    }
    pages.push({ page: p, widthMm: w / PT_PER_MM, heightMm: h / PT_PER_MM, texts, images });
  }
  await task.destroy();
  return pages;
}

function findText(pages, marker) {
  const hits = [];
  for (const pg of pages) for (const t of pg.texts) if (t.str.includes(marker)) hits.push({ page: pg.page, yTopMm: t.yTopMm, hMm: t.hMm });
  return hits;
}

// meta: { n, fillCount, figW, figH, figMaxMm }
export function check(pages, meta) {
  const r = { n: meta.n, pages: pages.length, problems: [] };
  const id = String(meta.n).padStart(3, '0');
  const hA = findText(pages, `HDGA${id}`), pA = findText(pages, `PARA${id}`);
  const hB = findText(pages, `HDGB${id}`), cap = findText(pages, `CAPB${id}`);
  if (hA.length !== 1 || pA.length !== 1 || hB.length !== 1 || cap.length !== 1) r.problems.push(`marker counts HA${hA.length} PA${pA.length} HB${hB.length} CAP${cap.length}`);
  const fill = pages.reduce((s, pg) => s + pg.texts.filter((t) => /^FILL\d+$/.test(t.str.trim())).length, 0);
  if (fill !== meta.fillCount) r.problems.push(`filler lines ${fill} != ${meta.fillCount}`);
  r.headingA = hA[0]; r.paraA = pA[0]; r.headingB = hB[0];
  // Heading A -> paragraph (text)
  r.orphanA = !!(hA[0] && pA[0] && pA[0].page > hA[0].page);
  // Heading B -> figure (image placement)
  const imgs = pages.flatMap((pg) => pg.images.map((im) => ({ ...im, page: pg.page })));
  const tall = imgs.filter((im) => im.pxW === meta.figW && im.pxH === meta.figH);
  r.figCount = tall.length;
  if (tall.length !== 1) r.problems.push(`figure painted ${tall.length} times`);
  const fig = tall[0];
  r.fig = fig ? { page: fig.page, topMm: +fig.topMm.toFixed(1), bottomMm: +fig.bottomMm.toFixed(1), widthMm: +(fig.rightMm - fig.leftMm).toFixed(1), heightMm: +(fig.bottomMm - fig.topMm).toFixed(1) } : null;
  r.orphanB = !!(hB[0] && fig && fig.page > hB[0].page);
  // Figure unclipped: inside content box (tolerance 0.3 mm) and expected height
  if (fig) {
    const tol = 0.3;
    const inside = fig.leftMm >= 16 - tol && fig.rightMm <= 194 + tol && fig.topMm >= 18 - tol && fig.bottomMm <= 297 - 20 + tol;
    r.figInside = inside;
    const hgt = fig.bottomMm - fig.topMm;
    r.figHeightOk = Math.abs(hgt - meta.figMaxMm) < 0.6;
    if (!inside) r.problems.push('figure outside content box');
  }
  // Caption on same page as figure (a caption left behind is a smaller defect, reported separately)
  r.capSplit = !!(cap[0] && fig && cap[0].page !== fig.page);
  r.orphan = r.orphanA || r.orphanB;
  return r;
}

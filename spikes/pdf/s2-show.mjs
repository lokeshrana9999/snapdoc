// Print a compact per-doc view of S2 results for the report.
import fs from 'node:fs';
import path from 'node:path';
import { OUT } from './lib.mjs';

for (const f of process.argv.slice(2)) {
  const { summary, results } = JSON.parse(fs.readFileSync(path.join(OUT, `s2-${f}.json`), 'utf8'));
  console.log(`== ${f}: pages ${summary.pageCounts}, orphanA ${summary.orphansA_headingThenParagraph.length}, orphanB ${summary.orphansB_headingThenFigure.length}, capLeft ${summary.captionLeftBehind.length}, ${summary.seconds}s`);
  for (const n of [0, 5, 10, 11, 12, 13, 14, 15, 20, 30, 39]) {
    const r = results[n];
    const h = (x) => (x ? `p${x.page}@${x.yTopMm.toFixed(0)}mm` : '-');
    console.log(`  n=${n} HA ${h(r.headingA)} PA ${h(r.paraA)} HB ${h(r.headingB)} fig p${r.fig?.page} ${r.fig?.topMm}-${r.fig?.bottomMm}mm pages ${r.pages}`);
  }
}

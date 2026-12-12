/**
 * Write the two privacy fixtures as PNGs for a look (or to open them in the annotator by hand):
 *   npx tsx apps/server/test/fixtures/privacy/write.ts <folder>
 * The tests generate them in memory and never need these files.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { renderCheckoutPage, renderLogScreenshot } from './generate.js';

const out = path.resolve(process.argv[2] ?? 'privacy-fixtures');
mkdirSync(out, { recursive: true });
for (const fixture of [renderLogScreenshot(), renderCheckoutPage()]) {
  writeFileSync(path.join(out, fixture.name), fixture.png);
  console.log(`${path.join(out, fixture.name)}  ${fixture.width}x${fixture.height}  ${fixture.png.length} bytes  ${fixture.sensitive.length} values`);
}

/**
 * Spike S5: can remark-stringify reproduce the three sample documents byte for byte?
 * Run: npx tsx spikes/s5-remark/s5.mts   (from the repo root)
 *
 * Three stages, each parse -> stringify of every sample, compared as raw text:
 *   A  library defaults
 *   B  tuned remark-stringify options + remark-gfm table options only
 *   C  the shipped configuration (packages/markdown/src/parse.ts): B plus our own
 *      table handler and source-form hints
 */
import { readFileSync, readdirSync } from 'node:fs';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkStringify from 'remark-stringify';
import { parseMarkdown, stringifyMarkdown } from '../../packages/markdown/src/parse.ts';

const samplesDir = new URL('../../assignment/samples/', import.meta.url);
const samples = readdirSync(samplesDir).map((dir) => ({
  dir,
  src: readFileSync(new URL(`${dir}/document.md`, samplesDir), 'utf8'),
}));

const plainParser = unified().use(remarkParse).use(remarkGfm);

const tunedOptions = {
  bullet: '-',
  emphasis: '*',
  strong: '*',
  fence: '`',
  fences: true,
  rule: '-',
  ruleRepetition: 3,
  ruleSpaces: false,
  listItemIndent: 'one',
  incrementListMarker: true,
  setext: false,
} as const;

const stages: { name: string; run: (src: string) => string }[] = [
  {
    name: 'A defaults',
    run: (src) => unified().use(remarkGfm).use(remarkStringify).stringify(plainParser.parse(src)),
  },
  {
    name: 'B tuned options',
    run: (src) =>
      unified()
        .use(remarkGfm, { tableCellPadding: true, tablePipeAlign: false })
        .use(remarkStringify, tunedOptions as never)
        .stringify(plainParser.parse(src)),
  },
  { name: 'C shipped codec config', run: (src) => stringifyMarkdown(parseMarkdown(src)) },
];

let shippedOk = true;
for (const stage of stages) {
  console.log(`\n== ${stage.name}`);
  for (const { dir, src } of samples) {
    const out = stage.run(src);
    if (out === src) {
      console.log(`  OK    ${dir}`);
      continue;
    }
    const a = src.split('\n');
    const b = out.split('\n');
    let diffLines = 0;
    for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) diffLines++;
    console.log(`  DIFF  ${dir}: ${diffLines} differing line(s)`);
    if (stage.name.startsWith('C')) shippedOk = false;
    if (process.argv.includes('-v')) {
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if (a[i] !== b[i]) console.log(`    L${i + 1}\n      src: ${JSON.stringify(a[i])}\n      out: ${JSON.stringify(b[i])}`);
      }
    }
  }
}
console.log(shippedOk ? '\nS5: byte-identical with the shipped configuration' : '\nS5: NOT byte-identical');
process.exit(shippedOk ? 0 : 1);

/**
 * Time the markdown serialise halves on the perf long document (2,000 blocks):
 * PM JSON -> mdast (pmToMdast) and mdast -> markdown (stringifyMarkdown).
 * usage: npx tsx scripts/bench-serialise.ts
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeDatasets, LONG } from '../apps/server/test/perf/datasets';
import { markdownToPM, pmToMarkdown, pmToMdast } from '../packages/markdown/src/codec';
import type { PMNode } from '../packages/markdown/src/define';
import { createIncrementalMarkdown } from '../packages/markdown/src/incremental';
import { stringifyMarkdown } from '../packages/markdown/src/parse';

const dir = mkdtempSync(path.join(tmpdir(), 'bench-serialise-'));
writeDatasets(dir);
const md = readFileSync(path.join(dir, LONG, 'document.md'), 'utf8');
const doc = markdownToPM(md);
console.log(`blocks: ${doc.content.length}, chars: ${md.length}`);

const time = (label: string, fn: () => unknown, runs = 15) => {
  for (let i = 0; i < 3; i++) fn();
  const t: number[] = [];
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    fn();
    t.push(performance.now() - s);
  }
  t.sort((a, b) => a - b);
  console.log(`${label}: median ${t[Math.floor(t.length / 2)]!.toFixed(1)} ms, min ${t[0]!.toFixed(1)} ms`);
};
const json = () => JSON.parse(JSON.stringify(doc));
time('structured copy (getJSON stand-in)', json);
time('pmToMdast', () => pmToMdast(doc));
const root = pmToMdast(doc);
time('stringifyMarkdown', () => stringifyMarkdown(root));

// Incremental: keys are the JSON block objects here (the editor uses PM nodes).
const reference = pmToMarkdown(doc);
const cold = () => createIncrementalMarkdown<PMNode>((n) => n).markdown(doc.content);
time('incremental, cold (nothing cached)', cold, 5);
const inc = createIncrementalMarkdown<PMNode>((n) => n);
if (inc.markdown(doc.content) !== reference) throw new Error('incremental output differs');
time('incremental, all cached', () => inc.markdown(doc.content));
let edits = 0;
time('incremental, one block retyped', () => {
  const i = 1000 + (edits++ % 50);
  const block = doc.content[i]!;
  doc.content[i] = { ...block, content: [{ type: 'text', text: `retyped ${edits}` }] };
  inc.markdown(doc.content);
});
if (inc.markdown(doc.content) !== pmToMarkdown(doc)) throw new Error('incremental output differs after edits');
console.log('incremental output matches pmToMarkdown');

/**
 * Turns test:perf results into a markdown table.
 *
 *   tsx scripts/perf-table.ts <results.json>                 one run
 *   tsx scripts/perf-table.ts <before.json> <after.json>     before / after / change
 *
 * Rows are "scenario: metric"; metrics that are zero in every run are left out.
 */
import { readFileSync } from 'node:fs';

type Results = Record<string, Record<string, number>>;
const [beforePath, afterPath] = process.argv.slice(2);
if (!beforePath) throw new Error('usage: perf-table.ts <results.json> [after.json]');
const before = JSON.parse(readFileSync(beforePath, 'utf8')) as Results;
const after = afterPath ? (JSON.parse(readFileSync(afterPath, 'utf8')) as Results) : null;

const lines: string[] = [];
if (after) lines.push('| scenario | metric | before | after | change |', '|---|---|---:|---:|---:|');
else lines.push('| scenario | metric | value |', '|---|---|---:|');
const scenarios = [...new Set([...Object.keys(before), ...Object.keys(after ?? {})])];
for (const scenario of scenarios) {
  const b = before[scenario] ?? {};
  const a = after?.[scenario] ?? {};
  const metrics = [...new Set([...Object.keys(b), ...Object.keys(a)])];
  for (const metric of metrics) {
    const bv = b[metric];
    const av = a[metric];
    if (!bv && !av) continue;
    if (after) {
      const change = bv && av !== undefined ? `${av - bv > 0 ? '+' : ''}${Math.round(((av - bv) / bv) * 100)}%` : '';
      lines.push(`| ${scenario} | ${metric} | ${bv ?? ''} | ${av ?? ''} | ${change} |`);
    } else {
      lines.push(`| ${scenario} | ${metric} | ${bv} |`);
    }
  }
}
console.log(lines.join('\n'));

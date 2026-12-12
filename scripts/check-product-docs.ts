/**
 * Check in-product docs before they ship: `npx tsx scripts/check-product-docs.ts [docs/product/<id> ...]`
 * (no argument: every folder under docs/product). For each doc:
 * - document.md exists, starts with an H1, and round-trips through the markdown codec unchanged;
 * - every image it references exists under images/;
 * - every `snapdoc-flow` block parses under the flow contract;
 * - every edits/<image>.json is a valid EditLayer whose source matches the image's sha256 and size.
 * Exits 1 with one line per problem.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { imageSize } from 'image-size';
import { EditLayerSchema } from '@snapdoc/contracts';
import { parse as parseFlow } from '@snapdoc/flow';
import { markdownToPM, pmToMarkdown } from '@snapdoc/markdown';

const root = path.resolve(import.meta.dirname, '..');
const base = path.join(root, 'docs', 'product');
const targets = process.argv.slice(2).length > 0
  ? process.argv.slice(2).map((p) => path.resolve(p))
  : existsSync(base) ? readdirSync(base).map((d) => path.join(base, d)).filter((d) => statSync(d).isDirectory()) : [];

const problems: string[] = [];
for (const dir of targets) {
  const id = path.basename(dir);
  const file = path.join(dir, 'document.md');
  if (!existsSync(file)) { problems.push(`${id}: no document.md`); continue; }
  const md = readFileSync(file, 'utf8');
  if (!/^# \S/.test(md)) problems.push(`${id}: line 1 is not an H1`);
  const again = pmToMarkdown(markdownToPM(md));
  if (again !== md) {
    const lines = md.split('\n');
    const other = again.split('\n');
    const at = lines.findIndex((line, i) => line !== other[i]);
    problems.push(`${id}: codec round trip changes line ${at + 1}: ${JSON.stringify(lines[at])} -> ${JSON.stringify(other[at])}`);
  }
  for (const match of md.matchAll(/!\[[^\]]*\]\(\.\/images\/([^)\s]+)\)/g)) {
    if (!existsSync(path.join(dir, 'images', decodeURIComponent(match[1]!)))) problems.push(`${id}: missing image ${match[1]}`);
  }
  for (const match of md.matchAll(/^```snapdoc-flow\n([\s\S]*?)\n```$/gm)) {
    const result = parseFlow(match[1]!);
    if (!result.ok) problems.push(`${id}: snapdoc-flow block (${result.reason}): ${result.errors.join('; ')}`);
  }
  const edits = path.join(dir, 'edits');
  if (existsSync(edits)) {
    for (const name of readdirSync(edits)) {
      const image = path.join(dir, 'images', name.replace(/\.json$/, ''));
      if (!existsSync(image)) { problems.push(`${id}: edits/${name} has no image`); continue; }
      const parsed = EditLayerSchema.safeParse(JSON.parse(readFileSync(path.join(edits, name), 'utf8')));
      if (!parsed.success) { problems.push(`${id}: edits/${name}: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`); continue; }
      const bytes = readFileSync(image);
      const size = imageSize(bytes);
      const sha = createHash('sha256').update(bytes).digest('hex');
      const { source } = parsed.data;
      if (source.sha256 !== sha || source.width !== size.width || source.height !== size.height) {
        problems.push(`${id}: edits/${name} source ${source.sha256.slice(0, 12)} ${source.width}x${source.height} != image ${sha.slice(0, 12)} ${size.width}x${size.height}`);
      }
    }
  }
}
for (const problem of problems) console.error(problem);
console.log(`${targets.length} docs checked, ${problems.length} problems`);
process.exit(problems.length > 0 ? 1 : 0);

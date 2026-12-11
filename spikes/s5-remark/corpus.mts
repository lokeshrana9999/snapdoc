/**
 * Scratch stress run: push every markdown file in the repo (outside node_modules) through
 * md -> PM -> md -> PM and report schema errors, non-fixed points and how far each file
 * moves from its source. Usage: npx tsx spikes/s5-remark/corpus.mts
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { getSchema } from '@tiptap/core';
import { Node } from '@tiptap/pm/model';
import { extensions, markdownToPM, pmToMarkdown } from '../../packages/markdown/src/index.ts';

const root = new URL('../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const schema = getSchema(extensions);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name.endsWith('.md')) out.push(full);
  }
  return out;
}

let bad = 0;
for (const file of walk(root)) {
  const md = readFileSync(file, 'utf8');
  try {
    const pm = markdownToPM(md);
    Node.fromJSON(schema, pm).check();
    const out = pmToMarkdown(pm);
    const pm2 = markdownToPM(out);
    const fixed = JSON.stringify(pm) === JSON.stringify(pm2) && pmToMarkdown(pm2) === out;
    const same = out === md.replace(/\r\n/g, '\n');
    if (!fixed) bad++;
    console.log(`${fixed ? 'fixed ' : 'NOTFIX'} ${same ? 'identical' : 'changed  '} ${file.slice(root.length)}`);
  } catch (e) {
    bad++;
    console.log(`ERROR  ${file.slice(root.length)}: ${(e as Error).message.slice(0, 200)}`);
  }
}
process.exit(bad ? 1 : 0);

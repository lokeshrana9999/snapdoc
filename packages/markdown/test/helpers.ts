import { readdirSync, readFileSync } from 'node:fs';
import { getSchema } from '@tiptap/core';
import { Node } from '@tiptap/pm/model';
import { extensions, markdownToPM, pmToMarkdown } from '../src';
import type { PMDoc } from '../src';

export const schema = getSchema(extensions);

const samplesRoot = new URL('../../../assignment/samples/', import.meta.url);
const fixturesRoot = new URL('./fixtures/', import.meta.url);

export interface Case {
  name: string;
  md: string;
}

export function loadSamples(): Case[] {
  return readdirSync(samplesRoot)
    .sort()
    .map((dir) => ({ name: dir, md: readFileSync(new URL(`${dir}/document.md`, samplesRoot), 'utf8') }));
}

export function loadFixtures(): Case[] {
  return readdirSync(fixturesRoot)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => ({ name: f.replace(/\.md$/, ''), md: readFileSync(new URL(f, fixturesRoot), 'utf8') }));
}

/** What `editor.getJSON()` would give for this document: every attribute spelled out, marks in schema order. */
export function throughSchema(doc: PMDoc): PMDoc {
  const node = Node.fromJSON(schema, doc);
  node.check();
  return node.toJSON() as PMDoc;
}

export interface Result {
  pm: PMDoc;
  out: string;
  pm2: PMDoc;
  out2: string;
}

export function roundtrip(md: string): Result {
  const pm = markdownToPM(md);
  const out = pmToMarkdown(pm);
  const pm2 = markdownToPM(out);
  const out2 = pmToMarkdown(pm2);
  return { pm, out, pm2, out2 };
}

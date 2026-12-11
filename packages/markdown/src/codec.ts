/**
 * The codec core: mdast <-> ProseMirror JSON, driven entirely by the block and mark registries.
 * It knows no node by name except `doc` (root) and `rawMarkdown` (fallback).
 *
 *   markdown --parseMarkdown--> mdast --mdastToPM--> PM JSON        (flat marks on text)
 *   PM JSON --pmToMdast--> mdast --stringifyMarkdown--> markdown    (marks nested again)
 */
import { getSchema } from '@tiptap/core';
import type { Nodes, Parents, PhrasingContent, Root, RootContent } from 'mdast';
import { blocks } from './blocks';
import { marks as markDefs } from './marks';
import { extensions } from './extensions';
import { parseMarkdown, setForm, stringifyMarkdown } from './parse';
import { markKey } from './util';
import type { BlockDef, FromPMContext, MarkDef, PMDoc, PMMark, PMNode, ToPMContext } from './define';

const blockByName = new Map(blocks.map((b) => [b.name, b]));
const markByMdast = new Map(markDefs.map((m) => [m.mdast, m]));
const markByName = new Map(markDefs.map((m) => [m.name, m]));
const docBlock = blockByName.get('doc');
const rawBlock = blockByName.get('rawMarkdown');
if (!docBlock || !rawBlock) throw new Error('the block registry needs `doc` and `rawMarkdown`');

/** mdast parents whose children are inline (phrasing) content. */
const PHRASING_PARENTS = new Set(['paragraph', 'heading', 'tableCell', 'strong', 'emphasis', 'delete', 'link', 'linkReference']);

// ------------------------------------------------------------------ mark order

let rankByMark: Map<string, number> | undefined;

/** PM keeps a node's marks in schema order (`Node.check()` rejects any other order). */
function markRank(name: string): number {
  rankByMark ??= new Map(Object.keys(getSchema(extensions).marks).map((n, i) => [n, i]));
  return rankByMark.get(name) ?? Number.MAX_SAFE_INTEGER;
}

function sortMarks(list: PMMark[]): PMMark[] {
  return [...list].sort((a, b) => markRank(a.type) - markRank(b.type));
}

// ------------------------------------------------------------------ markdown -> PM

function findBlock(node: Nodes): BlockDef | undefined {
  return blocks.find((def) => def.mdast.includes(node.type) && (!def.match || def.match(node)));
}

function applyMarks(n: PMNode, marks: PMMark[]): PMNode {
  const merged = [...(n.marks ?? [])];
  for (const m of marks) if (!merged.some((x) => x.type === m.type)) merged.push(m);
  if (merged.length > 0) n.marks = sortMarks(merged);
  return n;
}

function sameMarks(a: PMNode, b: PMNode): boolean {
  const ka = (a.marks ?? []).map(markKey).join('|');
  const kb = (b.marks ?? []).map(markKey).join('|');
  return ka === kb;
}

/** Merge neighbouring text nodes with equal marks and drop empty ones (PM forbids them). */
function mergeText(nodes: PMNode[]): PMNode[] {
  const out: PMNode[] = [];
  for (const n of nodes) {
    if (n.type === 'text') {
      if (!n.text) continue;
      const prev = out[out.length - 1];
      if (prev?.type === 'text' && sameMarks(prev, n)) {
        prev.text = (prev.text ?? '') + n.text;
        continue;
      }
    }
    out.push(n);
  }
  return out;
}

function convert(node: Nodes, marks: PMMark[], ctx: ToPMContext): PMNode[] {
  const markDef = markByMdast.get(node.type);
  if (markDef) {
    const next = [...marks, markDef.toMark(node)];
    if ('children' in node) return ctx.children(node as Parents, next);
    const value = 'value' in node ? String(node.value) : '';
    return value ? [applyMarks({ type: 'text', text: value }, next)] : [];
  }
  const def = findBlock(node) ?? rawBlock!;
  const out = def.toPM(node, ctx);
  const list = Array.isArray(out) ? out : [out];
  return marks.length > 0 ? list.map((n) => applyMarks(n, marks)) : list;
}

function makeToPMContext(source: string): ToPMContext {
  const ctx: ToPMContext = {
    source,
    children(parent, marks = []) {
      const inline = PHRASING_PARENTS.has(parent.type);
      const out: PMNode[] = [];
      for (const child of parent.children as Nodes[]) {
        if (inline) setForm(child, { inline: true });
        out.push(...convert(child, marks, ctx));
      }
      return mergeText(out);
    },
  };
  return ctx;
}

/** mdast to ProseMirror JSON. `source` is the markdown the tree was parsed from. */
export function mdastToPM(root: Root, source: string): PMDoc {
  return docBlock!.toPM(root, makeToPMContext(source)) as PMDoc;
}

/** Markdown text to ProseMirror JSON (what `editor.commands.setContent` accepts). */
export function markdownToPM(md: string): PMDoc {
  return mdastToPM(parseMarkdown(md), md);
}

// ------------------------------------------------------------------ PM -> markdown

interface Item {
  node: PMNode;
  marks: PMMark[];
}

const isLeafMark = (m: PMMark): boolean => {
  const def = markByName.get(m.type);
  return !!def && def.mdast === 'inlineCode';
};

function leafToMdast(n: PMNode, ctx: FromPMContext): PhrasingContent[] {
  const def = blockByName.get(n.type);
  if (!def) return [];
  if (n.type === 'text' && !n.text) return [];
  const out = def.fromPM(n, ctx);
  return (Array.isArray(out) ? out : [out]) as PhrasingContent[];
}

/**
 * Which wrapper goes outside when two marks cover exactly the same text. Links first; then
 * emphasis outside strong, because that is how `***x***` parses and how the serializer
 * writes it back without switching delimiters (`**_x_**`).
 */
const OUTER_FIRST = ['link', 'emphasis', 'strong', 'delete'];

function outerRank(m: PMMark): number {
  const i = OUTER_FIRST.indexOf(markByName.get(m.type)?.mdast ?? '');
  return i === -1 ? OUTER_FIRST.length : i;
}

function runLength(items: Item[], start: number, key: string, leaf: boolean): number {
  let len = 0;
  while (start + len < items.length) {
    const it = items[start + len]!;
    if (!it.marks.some((m) => markKey(m) === key)) break;
    // A leaf mark (inline code) holds text only, with nothing else left to wrap around it.
    if (leaf && (it.node.type !== 'text' || it.marks.some((m) => markKey(m) !== key))) break;
    len++;
  }
  return len;
}

const isSpace = (c: PhrasingContent): boolean => c.type === 'break';

/** Move leading / trailing whitespace and breaks out of a wrapper: `**a **` is not bold in markdown. */
function trimEdges(children: PhrasingContent[]): { before: PhrasingContent[]; core: PhrasingContent[]; after: PhrasingContent[] } {
  const core = [...children];
  const before: PhrasingContent[] = [];
  const after: PhrasingContent[] = [];
  for (;;) {
    const first = core[0];
    if (!first) break;
    if (isSpace(first)) {
      before.push(core.shift()!);
      continue;
    }
    if (first.type === 'text') {
      const m = /^\s+/.exec(first.value);
      if (!m) break;
      before.push({ type: 'text', value: m[0] });
      const rest = first.value.slice(m[0].length);
      if (!rest) {
        core.shift();
        continue;
      }
      core[0] = { ...first, value: rest };
    }
    break;
  }
  for (;;) {
    const last = core[core.length - 1];
    if (!last) break;
    if (isSpace(last)) {
      after.unshift(core.pop()!);
      continue;
    }
    if (last.type === 'text') {
      const m = /\s+$/.exec(last.value);
      if (!m) break;
      after.unshift({ type: 'text', value: m[0] });
      const rest = last.value.slice(0, last.value.length - m[0].length);
      if (!rest) {
        core.pop();
        continue;
      }
      core[core.length - 1] = { ...last, value: rest };
    }
    break;
  }
  return { before, core, after };
}

function mergeMdastText(nodes: PhrasingContent[]): PhrasingContent[] {
  const out: PhrasingContent[] = [];
  for (const n of nodes) {
    const prev = out[out.length - 1];
    if (n.type === 'text' && prev?.type === 'text') {
      out[out.length - 1] = { ...prev, value: prev.value + n.value };
    } else if (!(n.type === 'text' && n.value === '')) {
      out.push(n);
    }
  }
  return out;
}

function wrapMark(def: MarkDef, mark: PMMark, children: PhrasingContent[]): PhrasingContent[] {
  if (def.mdast === 'link') return [def.fromMark(mark, children, '')];
  const { before, core, after } = trimEdges(children);
  if (core.length === 0) return children;
  return [...before, def.fromMark(mark, core, ''), ...after];
}

/**
 * Rebuild nested mdast marks from PM's flat marks. At each position take the mark that
 * stays on longest (links, being first in schema order, win ties and end up outermost),
 * wrap that run, and recurse on what is left inside it. Inline code is a leaf: it can only
 * be innermost, so it is chosen last.
 */
function build(items: Item[], ctx: FromPMContext): PhrasingContent[] {
  const out: PhrasingContent[] = [];
  let i = 0;
  while (i < items.length) {
    const item = items[i]!;
    if (item.marks.length === 0) {
      out.push(...leafToMdast(item.node, ctx));
      i++;
      continue;
    }
    const wrappers = item.marks.filter((m) => !isLeafMark(m));
    const pool = (wrappers.length > 0 ? wrappers : item.marks)
      .map((m, index) => ({ m, index }))
      .sort((a, b) => outerRank(a.m) - outerRank(b.m) || a.index - b.index)
      .map(({ m }) => m);
    let best = pool[0]!;
    let bestLen = 0;
    for (const m of pool) {
      const len = runLength(items, i, markKey(m), isLeafMark(m));
      if (len > bestLen) {
        best = m;
        bestLen = len;
      }
    }
    const key = markKey(best);
    const def = markByName.get(best.type)!;
    const run = items.slice(i, i + bestLen);
    if (isLeafMark(best)) {
      out.push(def.fromMark(best, [], run.map((r) => r.node.text ?? '').join('')));
    } else {
      const inner = run.map((r) => ({ node: r.node, marks: r.marks.filter((m) => markKey(m) !== key) }));
      out.push(...wrapMark(def, best, build(inner, ctx)));
    }
    i += bestLen;
  }
  return mergeMdastText(out);
}

function makeFromPMContext(): FromPMContext {
  const ctx: FromPMContext = {
    blocks(n) {
      return (n.content ?? []).flatMap((child) => blockToMdast(child, ctx));
    },
    inline(n) {
      const items: Item[] = (n.content ?? []).map((child) => ({
        node: child,
        marks: sortMarks((child.marks ?? []).filter((m) => markByName.has(m.type))),
      }));
      return build(items, ctx);
    },
  };
  return ctx;
}

function blockToMdast(n: PMNode, ctx: FromPMContext): RootContent[] {
  const def = blockByName.get(n.type);
  // A node this registry does not know (an editor-only extension): keep its content.
  if (!def) return ctx.blocks(n);
  const out = def.fromPM(n, ctx);
  const list = Array.isArray(out) ? out : [out];
  // An empty paragraph has no markdown form; writing it would only add blank lines.
  return list.filter((x) => !(x.type === 'paragraph' && x.children.length === 0));
}

/** ProseMirror JSON (`editor.getJSON()`) to mdast. */
export function pmToMdast(doc: PMDoc): Root {
  const children = docBlock!.fromPM(doc, makeFromPMContext());
  return { type: 'root', children: (Array.isArray(children) ? children : [children]) as Root['children'] };
}

/** ProseMirror JSON to markdown text. */
export function pmToMarkdown(doc: PMDoc): string {
  return stringifyMarkdown(pmToMdast(doc));
}

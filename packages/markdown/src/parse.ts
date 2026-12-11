/**
 * The one markdown parser/stringifier. Everything else (editor codec, later the PDF
 * print renderer) starts from the mdast tree `parseMarkdown` returns.
 *
 * Stringifying is tuned (spike S5, spikes/s5-remark/RESULT.md) so the three samples
 * come back byte for byte:
 *   - `-` bullets, `*` emphasis and strong, backtick fences, `---` rules, ATX headings,
 *     list content indented by one space after the marker;
 *   - tables written the way the samples are (`| a | b |`, `| --- | --- |`, no column
 *     padding), which remark-gfm's own table serializer cannot do, so `table` is ours;
 *   - a few source-form details that mdast drops are read back from the source text at
 *     parse time (`data.marker`, `data.form`, `data.spaces`) and honoured on output.
 */
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkStringify from 'remark-stringify';
import { defaultHandlers } from 'mdast-util-to-markdown';
import type { Handle } from 'mdast-util-to-markdown';
import type { Options as StringifyOptions } from 'remark-stringify';
import type { Nodes, Root, Table, Text } from 'mdast';

/** Extra facts about the source form of a node, stored in `node.data`. */
export interface SourceForm {
  /** list: the bullet character (`-`, `*`, `+`) or ordered delimiter (`.`, `)`) used in the source */
  marker?: string;
  /** link: `angle` for `<https://x>`, `bare` for a literal autolink; absent for `[text](url)` */
  form?: 'angle' | 'bare';
  /** break: written as two trailing spaces rather than a backslash */
  spaces?: boolean;
  /** html / reference nodes in phrasing position (set by the codec) */
  inline?: boolean;
  /** list item inside a task list (set by taskList while converting) */
  task?: boolean;
  /** table header row / cell alignment (set by the codec while converting) */
  header?: boolean;
  align?: 'left' | 'right' | 'center' | null;
}

export function formOf(node: { data?: unknown }): SourceForm {
  return (node.data ?? {}) as SourceForm;
}

export function setForm(node: { data?: unknown }, form: SourceForm): void {
  node.data = { ...(node.data as object | undefined), ...form };
}

const parser = unified().use(remarkParse).use(remarkGfm);

/**
 * Line endings and BOM: CRLF and lone CR become LF and a leading BOM is dropped, so the
 * editor never writes mixed endings and source offsets match the text the tree was built from.
 */
export function normalizeSource(md: string): string {
  return md.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
}

/** Markdown text to mdast (CommonMark + GFM), with source-form hints in `data`. */
export function parseMarkdown(md: string): Root {
  const source = normalizeSource(md);
  const tree = parser.parse(source);
  annotate(tree, source);
  return tree;
}

function annotate(node: Nodes, source: string): void {
  const start = node.position?.start.offset;
  switch (node.type) {
    case 'list': {
      if (start !== undefined) {
        let i = start;
        if (node.ordered) while (i < source.length && /\d/.test(source[i] ?? '')) i++;
        const ch = source[i];
        if (ch === '-' || ch === '*' || ch === '+' || ch === '.' || ch === ')') setForm(node, { marker: ch });
      }
      break;
    }
    case 'break':
      if (start !== undefined && source[start] === ' ') setForm(node, { spaces: true });
      break;
    case 'link': {
      const first = start === undefined ? '[' : (source[start] ?? '[');
      if (first === '<') setForm(node, { form: 'angle' });
      else if (first !== '[') setForm(node, { form: 'bare' });
      break;
    }
    default:
      break;
  }
  if ('children' in node) for (const child of node.children) annotate(child as Nodes, source);
}

// ---------------------------------------------------------------- stringify

const table: Handle = (node, _parent, state, info) => {
  const t = node as Table;
  const exitTable = state.enter('table');
  const rows = t.children.map((row) => {
    const exitRow = state.enter('tableRow');
    const cells = row.children.map((cell) => {
      const exitCell = state.enter('tableCell');
      const exitPhrasing = state.enter('phrasing');
      const value = state.containerPhrasing(cell, { ...info, before: ' ', after: ' ' });
      exitPhrasing();
      exitCell();
      return value;
    });
    exitRow();
    return cells;
  });
  exitTable();
  if (rows.length === 0) return '';
  const align = t.align ?? [];
  const columns = Math.max(align.length, ...rows.map((r) => r.length));
  const head = rows[0] ?? [];
  while (head.length < columns) head.push('');
  const delimiter = Array.from({ length: columns }, (_, i) => {
    const a = align[i];
    return a === 'left' ? ':---' : a === 'right' ? '---:' : a === 'center' ? ':---:' : '---';
  });
  // `| a | b |`; an empty cell is a single space (`| a | |`), as editors write it
  const line = (cells: string[]) => `|${cells.map((c) => (c === '' ? ' ' : ` ${c} `)).join('|')}|`;
  return [line(head), line(delimiter), ...rows.slice(1).map(line)].join('\n');
};

/** Honour the source bullet / ordered delimiter; the library still switches it when two lists touch. */
const list: Handle = (node, parent, state, info) => {
  const marker = formOf(node).marker;
  const ordered = (node as { ordered?: boolean | null }).ordered === true;
  const options = state.options as Record<string, unknown>;
  const key = ordered ? 'bulletOrdered' : 'bullet';
  const valid = ordered ? marker === '.' || marker === ')' : marker === '-' || marker === '*' || marker === '+';
  if (!valid) return defaultHandlers.list(node as never, parent, state, info);
  const saved = options[key];
  options[key] = marker;
  try {
    return defaultHandlers.list(node as never, parent, state, info);
  } finally {
    options[key] = saved;
  }
};

const hardBreak: Handle = (node, parent, state, info) => {
  if (formOf(node).spaces && !state.stack.includes('tableCell')) return '  \n';
  return defaultHandlers.break(node as never, parent, state, info);
};

function plainText(node: { children?: unknown[] }): string | null {
  const only = node.children?.length === 1 ? (node.children[0] as { type: string; value?: string }) : null;
  return only && only.type === 'text' ? (only.value ?? '') : null;
}

const link: Handle & { peek?: unknown } = (node, parent, state, info) => {
  const form = formOf(node).form;
  const text = plainText(node as { children?: unknown[] });
  const url = (node as { url: string }).url;
  const title = (node as { title?: string | null }).title;
  if (form === 'bare' && text !== null && !title) return text;
  if (form === 'angle' && text !== null && !title && (text === url || `mailto:${text}` === url)) return `<${text}>`;
  return defaultHandlers.link(node as never, parent, state, info);
};
link.peek = (node: Nodes) => {
  const form = formOf(node).form;
  if (form === 'angle') return '<';
  if (form === 'bare') return plainText(node as { children?: unknown[] })?.[0] ?? '[';
  return '[';
};

/** All plain text under a node (text and inline code), for deciding whether `~` could pair. */
function textUnder(node: { value?: string; children?: unknown[] }): string {
  if (typeof node.value === 'string') return node.value;
  return (node.children ?? []).map((c) => textUnder(c as { value?: string; children?: unknown[] })).join('');
}

/** A private-use code point that does not occur in `value`, to stand in for a character while escaping. */
function freeMask(value: string, avoid = ''): string {
  for (let code = 0xe000; code <= 0xf8ff; code++) {
    const ch = String.fromCharCode(code);
    if (!value.includes(ch) && !avoid.includes(ch)) return ch;
  }
  throw new Error('no free private-use character');
}

/**
 * remark-gfm makes the serializer escape every `~`, because two of them can open a
 * strikethrough. That turns plain prose like "~3 h" into "\~3 h". Escape tildes only when
 * the surrounding text could really form a pair (`~~`, or a `~` followed by non-space and a
 * later `~` preceded by non-space); otherwise write them as typed.
 *
 * A `~` at the edge of a text node that touches another `~` (the delimiter of a strikethrough
 * around it, or a neighbouring strikethrough) is always escaped: `~~~x~~` would be a code fence
 * and `~~go~~~` would not close.
 */
const text: Handle = (node, parent, state, info) => {
  const value = (node as Text).value;
  if (!value.includes('~')) return defaultHandlers.text(node as never, parent, state, info);
  const around = parent ? textUnder(parent as never) : value;
  const couldPair = /~~/.test(around) || /~[^\s~]([^~]*[^\s~])?~/.test(around);
  // `info.before` / `info.after` hold what is written right next to this node: for a text
  // inside `~~...~~` that is the delimiter itself, so a `~` at the edge would merge into it.
  const edgeStart = value.startsWith('~') && info.before.endsWith('~');
  const edgeEnd = value.endsWith('~') && info.after.startsWith('~');
  if (couldPair) return defaultHandlers.text(node as never, parent, state, info);
  // Prose tildes: hide them from the escaper, then write them back, except at an edge.
  const mask = freeMask(value);
  const edge = freeMask(value, mask);
  let chars = value.replaceAll('~', mask);
  if (edgeStart) chars = edge + chars.slice(1);
  if (edgeEnd) chars = chars.slice(0, -1) + edge;
  const out = defaultHandlers.text({ ...(node as Text), value: chars } as never, parent, state, info);
  return out.replaceAll(mask, '~').replaceAll(edge, '\\~');
};

export const stringifyOptions: StringifyOptions = {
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
  resourceLink: true,
  handlers: { table, list, text, break: hardBreak, link: link as Handle },
};

const stringifier = unified().use(remarkGfm).use(remarkStringify, stringifyOptions);

/** mdast to markdown text, in the house style of the samples. Always ends with one newline. */
export function stringifyMarkdown(root: Root): string {
  return stringifier.stringify(root);
}

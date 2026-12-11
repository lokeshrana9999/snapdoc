import type { Nodes, Root } from 'mdast';
import { Node } from '@tiptap/core';
import { defineBlock } from '../define';
import type { ToPMContext } from '../define';
import { formOf, stringifyMarkdown } from '../parse';

/**
 * The exact markdown of a node, so a construct with no block of its own survives a round
 * trip untouched: raw html, link reference definitions, footnote definitions, and anything a
 * future remark plugin adds. The codec routes every mdast node nothing else claims here.
 */
export function rawSource(n: Nodes, ctx: ToPMContext): string {
  if (n.type === 'html') return n.value;
  const start = n.position?.start;
  const end = n.position?.end;
  if (start?.offset !== undefined && end?.offset !== undefined) {
    const slice = ctx.source.slice(start.offset, end.offset);
    // A multi-line slice inside a container still carries the `> ` / indent prefixes.
    if (!slice.includes('\n') || start.column === 1) return slice;
  }
  return stringifyMarkdown({ type: 'root', children: [n] } as Root).replace(/\n$/, '');
}

/** The DOM is not in this package's type libs (it runs in Node); only the two members used. */
interface ElementLike {
  getAttribute(name: string): string | null;
  textContent: string | null;
}

function rawAttrsFromElement(el: unknown, kindAttribute: string) {
  const e = el as ElementLike;
  return { source: e.getAttribute('data-source') ?? e.textContent ?? '', kind: e.getAttribute(kindAttribute) || 'html' };
}

const rawAttributes = {
  source: { default: '', rendered: false },
  kind: { default: 'html', rendered: false },
  // `frontmatter` only: the blank lines that followed the closing fence, kept to write them back.
  gap: { default: '\n\n', rendered: false },
};

/** Block-level raw markdown: an atom showing its source text. */
export const RawMarkdownBlock = Node.create({
  name: 'rawMarkdown',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => rawAttributes,
  parseHTML: () => [
    {
      tag: 'div[data-raw-markdown]',
      getAttrs: (el) => rawAttrsFromElement(el, 'data-raw-markdown'),
    },
  ],
  renderHTML: ({ node }) => [
    'div',
    { 'data-raw-markdown': String(node.attrs.kind), 'data-source': String(node.attrs.source), class: 'raw-markdown' },
    ['pre', {}, String(node.attrs.source)],
  ],
  renderText: ({ node }) => String(node.attrs.source),
});

/** Inline raw markdown (`<kbd>`, `[^1]`, `[text][ref]`): an atom inside a paragraph. */
export const RawMarkdownInline = Node.create({
  name: 'rawInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => rawAttributes,
  parseHTML: () => [
    {
      tag: 'span[data-raw-inline]',
      getAttrs: (el) => rawAttrsFromElement(el, 'data-raw-inline'),
    },
  ],
  renderHTML: ({ node }) => [
    'span',
    { 'data-raw-inline': String(node.attrs.kind), 'data-source': String(node.attrs.source), class: 'raw-markdown-inline' },
    String(node.attrs.source),
  ],
  renderText: ({ node }) => String(node.attrs.source),
});

export const rawMarkdown = defineBlock({
  name: 'rawMarkdown',
  mdast: ['html', 'definition', 'footnoteDefinition'],
  toPM(n, ctx) {
    const attrs = { source: rawSource(n, ctx), kind: n.type };
    return formOf(n).inline ? { type: 'rawInline', attrs } : { type: 'rawMarkdown', attrs };
  },
  fromPM(n) {
    return { type: 'html', value: String(n.attrs?.source ?? '') };
  },
  tiptap: [RawMarkdownBlock, RawMarkdownInline],
});

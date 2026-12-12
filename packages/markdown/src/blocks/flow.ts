import type { Code, Nodes } from 'mdast';
import { Node } from '@tiptap/core';
import { FLOW_LANG } from '@snapdoc/flow';
import { defineBlock } from '../define';

/** The reserved fence: exactly the `snapdoc-flow` info string, no metadata. */
export const isFlowFence = (n: Nodes): boolean => n.type === 'code' && n.lang === FLOW_LANG && !n.meta;

/** The DOM is not in this package's type libs (it runs in Node); only the two members used. */
interface ElementLike {
  getAttribute(name: string): string | null;
  textContent: string | null;
}

/** Block atom holding the fence body byte for byte; the editor view renders it, the codec never parses it. */
export const FlowBlock = Node.create({
  name: 'flow',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => ({ source: { default: '', rendered: false } }),
  parseHTML: () => [
    {
      tag: 'div[data-flow]',
      getAttrs: (el) => {
        const e = el as ElementLike;
        return { source: e.getAttribute('data-source') ?? e.textContent ?? '' };
      },
    },
  ],
  renderHTML: ({ node }) => [
    'div',
    { 'data-flow': '', 'data-source': String(node.attrs.source), class: 'flow-block' },
    ['pre', {}, String(node.attrs.source)],
  ],
  renderText: ({ node }) => String(node.attrs.source),
});

/**
 * A `snapdoc-flow` fenced block (a process map as one JSON object). The body is kept verbatim:
 * this block never validates or canonicalises it, so invalid, future-version and hand-formatted
 * diagrams survive load and save untouched. Only an explicit graph change (a later phase)
 * rewrites the bytes. `codeBlock` excludes exactly this fence, so the two never overlap.
 */
export const flow = defineBlock({
  name: 'flow',
  mdast: ['code'],
  match: isFlowFence,
  toPM(n) {
    return { type: 'flow', attrs: { source: (n as Code).value } };
  },
  fromPM(n) {
    return { type: 'code', lang: FLOW_LANG, meta: null, value: String(n.attrs?.source ?? '') };
  },
  tiptap: [FlowBlock],
});

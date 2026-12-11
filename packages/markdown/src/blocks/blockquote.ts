import type { Blockquote } from 'mdast';
import { defineBlock } from '../define';
import { node, orEmptyParagraph } from '../util';

/** Block quotes, nested to any depth. Editor behaviour: StarterKit. */
export const blockquote = defineBlock({
  name: 'blockquote',
  mdast: ['blockquote'],
  toPM(n, ctx) {
    return node('blockquote', undefined, orEmptyParagraph(ctx.children(n as Blockquote)));
  },
  fromPM(n, ctx) {
    return { type: 'blockquote', children: ctx.blocks(n) as Blockquote['children'] };
  },
});

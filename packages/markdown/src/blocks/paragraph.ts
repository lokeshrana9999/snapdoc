import type { Paragraph } from 'mdast';
import { defineBlock } from '../define';
import { node } from '../util';

/** Paragraph (and, by extension, `paragraph > image`). Editor behaviour: StarterKit. */
export const paragraph = defineBlock({
  name: 'paragraph',
  mdast: ['paragraph'],
  toPM(n, ctx) {
    return node('paragraph', undefined, ctx.children(n as Paragraph));
  },
  fromPM(n, ctx) {
    return { type: 'paragraph', children: ctx.inline(n) };
  },
});

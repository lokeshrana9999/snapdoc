import type { Paragraph } from 'mdast';
import { node } from '../util';
import { definePhrasingBlock } from './phrasing';

/** Paragraph (and, by extension, `paragraph > image`). Editor behaviour: StarterKit. */
export const paragraph = definePhrasingBlock({
  name: 'paragraph',
  mdast: ['paragraph'],
  toPM(n, ctx) {
    return node('paragraph', undefined, ctx.children(n as Paragraph));
  },
  fromPM(n, ctx) {
    return { type: 'paragraph', children: ctx.inline(n) };
  },
});

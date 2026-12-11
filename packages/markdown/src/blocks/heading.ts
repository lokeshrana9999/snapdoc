import type { Heading } from 'mdast';
import { defineBlock } from '../define';
import { node } from '../util';

/** Headings 1-6 (ATX on output). Editor behaviour: StarterKit. */
export const heading = defineBlock({
  name: 'heading',
  mdast: ['heading'],
  toPM(n, ctx) {
    const h = n as Heading;
    return node('heading', { level: h.depth }, ctx.children(h));
  },
  fromPM(n, ctx) {
    const level = Number(n.attrs?.level ?? 1);
    const depth = Math.min(6, Math.max(1, Number.isFinite(level) ? level : 1)) as 1 | 2 | 3 | 4 | 5 | 6;
    return { type: 'heading', depth, children: ctx.inline(n) };
  },
});

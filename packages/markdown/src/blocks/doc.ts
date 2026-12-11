import type { Root } from 'mdast';
import { defineBlock } from '../define';
import { orEmptyParagraph } from '../util';

/** The document root. Editor behaviour (Document) comes from StarterKit, see ../extensions.ts. */
export const doc = defineBlock({
  name: 'doc',
  mdast: ['root'],
  toPM(node, ctx) {
    return { type: 'doc', content: orEmptyParagraph(ctx.children(node as Root)) };
  },
  // The codec wraps these children in the mdast root itself.
  fromPM(node, ctx) {
    return ctx.blocks(node);
  },
});

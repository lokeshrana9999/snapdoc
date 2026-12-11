import { defineBlock } from '../define';
import { rawSource } from './rawMarkdown';

/**
 * Inline constructs with no mark of their own: footnote references and reference-style
 * links/images. Kept as source text; the PM node itself is defined in rawMarkdown.ts.
 */
export const rawInline = defineBlock({
  name: 'rawInline',
  mdast: ['footnoteReference', 'linkReference', 'imageReference'],
  toPM(n, ctx) {
    return { type: 'rawInline', attrs: { source: rawSource(n, ctx), kind: n.type } };
  },
  fromPM(n) {
    return { type: 'html', value: String(n.attrs?.source ?? '') };
  },
});

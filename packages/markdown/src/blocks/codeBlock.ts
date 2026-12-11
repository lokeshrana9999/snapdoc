import type { Code } from 'mdast';
import { defineBlock } from '../define';
import { fidelityAttributes } from '../fidelity';
import { node, textOf } from '../util';

/**
 * Fenced code. `language` is the info string's first word, `meta` the rest (`title="x"`).
 * Indented code in the source becomes a fenced block on output. Editor behaviour: StarterKit.
 */
export const codeBlock = defineBlock({
  name: 'codeBlock',
  mdast: ['code'],
  toPM(n) {
    const code = n as Code;
    return node(
      'codeBlock',
      { language: code.lang ?? null, meta: code.meta ?? null },
      code.value ? [{ type: 'text', text: code.value }] : [],
    );
  },
  fromPM(n) {
    const language = typeof n.attrs?.language === 'string' && n.attrs.language ? n.attrs.language : null;
    const meta = language && typeof n.attrs?.meta === 'string' && n.attrs.meta ? n.attrs.meta : null;
    return { type: 'code', lang: language, meta, value: textOf(n) };
  },
  tiptap: [fidelityAttributes('codeBlock', ['codeBlock'], { meta: null })],
});

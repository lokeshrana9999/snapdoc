import type { Break } from 'mdast';
import { defineBlock } from '../define';
import { fidelityAttributes } from '../fidelity';
import { formOf, setForm } from '../parse';
import { node } from '../util';

/** Hard line break. `spaces` keeps the two-trailing-spaces form; the default is a backslash. */
export const hardBreak = defineBlock({
  name: 'hardBreak',
  mdast: ['break'],
  toPM(n) {
    return node('hardBreak', formOf(n).spaces ? { spaces: true } : undefined);
  },
  fromPM(n) {
    const br: Break = { type: 'break' };
    if (n.attrs?.spaces === true) setForm(br, { spaces: true });
    return br;
  },
  tiptap: [fidelityAttributes('hardBreak', ['hardBreak'], { spaces: false })],
});

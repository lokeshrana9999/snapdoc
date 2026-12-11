import type { Text } from 'mdast';
import { defineBlock } from '../define';

/** Plain text. The codec applies the active marks to what this returns. Editor behaviour: StarterKit. */
export const text = defineBlock({
  name: 'text',
  mdast: ['text'],
  toPM(n) {
    return { type: 'text', text: (n as Text).value };
  },
  fromPM(n) {
    return { type: 'text', value: n.text ?? '' };
  },
});

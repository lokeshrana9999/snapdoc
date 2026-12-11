import { defineBlock } from '../define';

/** Thematic break, written `---`. Editor behaviour: StarterKit. */
export const horizontalRule = defineBlock({
  name: 'horizontalRule',
  mdast: ['thematicBreak'],
  toPM() {
    return { type: 'horizontalRule' };
  },
  fromPM() {
    return { type: 'thematicBreak' };
  },
});

import type { ListItem } from 'mdast';
import { TaskItem } from '@tiptap/extension-list';
import { defineBlock } from '../define';
import { fidelityAttributes } from '../fidelity';
import { formOf } from '../parse';
import { node, withLeadingParagraph } from '../util';

/** Item of a task list; `checked` round-trips `[x]` / `[ ]`. Nested content is allowed. */
export const taskItem = defineBlock({
  name: 'taskItem',
  mdast: ['listItem'],
  match: (n) => n.type === 'listItem' && formOf(n).task === true,
  toPM(n, ctx) {
    const item = n as ListItem;
    return node(
      'taskItem',
      { checked: item.checked === true, spread: item.spread === true },
      withLeadingParagraph(ctx.children(item)),
    );
  },
  fromPM(n, ctx) {
    return {
      type: 'listItem',
      checked: n.attrs?.checked === true,
      spread: n.attrs?.spread === true,
      children: ctx.blocks(n) as ListItem['children'],
    };
  },
  tiptap: [TaskItem.configure({ nested: true }), fidelityAttributes('taskItem', ['taskItem'], { spread: false })],
});

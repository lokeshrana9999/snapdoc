import type { ListItem } from 'mdast';
import { ListItem as TiptapListItem } from '@tiptap/extension-list';
import { defineBlock } from '../define';
import { fidelityAttributes } from '../fidelity';
import { formOf } from '../parse';
import { node, withLeadingParagraph } from '../util';

/**
 * Item of a bullet or ordered list. `spread` keeps blank lines between its blocks.
 * `checked` is normally null; it only holds a value for a `1. [x] item` in an ordered list,
 * which has no task-list node, so the box is kept as data instead of being dropped.
 */
export const listItem = defineBlock({
  name: 'listItem',
  mdast: ['listItem'],
  match: (n) => n.type === 'listItem' && formOf(n).task !== true,
  toPM(n, ctx) {
    const item = n as ListItem;
    return node(
      'listItem',
      { spread: item.spread === true, checked: item.checked ?? null },
      withLeadingParagraph(ctx.children(item)),
    );
  },
  fromPM(n, ctx) {
    const item: ListItem = {
      type: 'listItem',
      spread: n.attrs?.spread === true,
      children: ctx.blocks(n) as ListItem['children'],
    };
    if (typeof n.attrs?.checked === 'boolean') item.checked = n.attrs.checked;
    return item;
  },
  tiptap: [TiptapListItem, fidelityAttributes('listItem', ['listItem'], { spread: false, checked: null })],
});

import type { List, ListItem } from 'mdast';
import { OrderedList } from '@tiptap/extension-list';
import { defineBlock } from '../define';
import { fidelityAttributes } from '../fidelity';
import { formOf, setForm } from '../parse';
import { node } from '../util';

/**
 * Ordered list. `start` is kept (sample 02 relies on it: CommonMark splits its steps into
 * separate lists starting at 2, 3, 4), plus `spread` and the `.` / `)` delimiter.
 */
export const orderedList = defineBlock({
  name: 'orderedList',
  mdast: ['list'],
  match: (n) => n.type === 'list' && n.ordered === true,
  toPM(n, ctx) {
    const list = n as List;
    const marker = formOf(list).marker ?? null;
    return node(
      'orderedList',
      { start: list.start ?? 1, spread: list.spread === true, marker },
      ctx.children(list),
    );
  },
  fromPM(n, ctx) {
    const start = Number(n.attrs?.start ?? 1);
    const list: List = {
      type: 'list',
      ordered: true,
      start: Number.isInteger(start) && start >= 0 ? start : 1,
      spread: n.attrs?.spread === true,
      children: ctx.blocks(n) as ListItem[],
    };
    if (typeof n.attrs?.marker === 'string') setForm(list, { marker: n.attrs.marker });
    return list;
  },
  tiptap: [OrderedList, fidelityAttributes('orderedList', ['orderedList'], { spread: false, marker: null })],
});

import type { List, ListItem } from 'mdast';
import { BulletList } from '@tiptap/extension-list';
import { defineBlock } from '../define';
import { fidelityAttributes } from '../fidelity';
import { formOf, setForm } from '../parse';
import { node } from '../util';

/** A list is a task list when any item carries a `[ ]` / `[x]` box. */
export function isTaskList(list: List): boolean {
  return !list.ordered && list.children.some((item) => item.checked !== null && item.checked !== undefined);
}

/**
 * Unordered list. `spread` keeps loose lists loose; `marker` keeps `-` / `*` / `+`.
 * Items are `listItem` (see listItem.ts).
 */
export const bulletList = defineBlock({
  name: 'bulletList',
  mdast: ['list'],
  match: (n) => n.type === 'list' && !n.ordered && !isTaskList(n),
  toPM(n, ctx) {
    const list = n as List;
    const marker = formOf(list).marker ?? null;
    return node('bulletList', { spread: list.spread === true, marker }, ctx.children(list));
  },
  fromPM(n, ctx) {
    const list: List = {
      type: 'list',
      ordered: false,
      start: null,
      spread: n.attrs?.spread === true,
      children: ctx.blocks(n) as ListItem[],
    };
    if (typeof n.attrs?.marker === 'string') setForm(list, { marker: n.attrs.marker });
    return list;
  },
  tiptap: [BulletList, fidelityAttributes('bulletList', ['bulletList'], { spread: false, marker: null })],
});

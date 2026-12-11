import type { List, ListItem } from 'mdast';
import { TaskList } from '@tiptap/extension-list';
import { defineBlock } from '../define';
import { fidelityAttributes } from '../fidelity';
import { formOf, setForm } from '../parse';
import { node } from '../util';
import { isTaskList } from './bulletList';

/**
 * GFM task list (`- [ ]` / `- [x]`). An unordered list with at least one boxed item; items
 * without a box become unchecked tasks (a mixed list cannot be represented, see RESULT.md).
 */
export const taskList = defineBlock({
  name: 'taskList',
  mdast: ['list'],
  match: (n) => n.type === 'list' && isTaskList(n),
  toPM(n, ctx) {
    const list = n as List;
    for (const item of list.children) setForm(item, { task: true });
    const marker = formOf(list).marker ?? null;
    return node('taskList', { spread: list.spread === true, marker }, ctx.children(list));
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
  tiptap: [TaskList, fidelityAttributes('taskList', ['taskList'], { spread: false, marker: null })],
});

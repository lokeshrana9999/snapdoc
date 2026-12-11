import type { TableCell, TableRow } from 'mdast';
import { TableRow as TiptapTableRow } from '@tiptap/extension-table';
import { defineBlock } from '../define';
import { node } from '../util';

/** Table row; cells are `tableHeader` in the first row and `tableCell` below it. */
export const tableRow = defineBlock({
  name: 'tableRow',
  mdast: ['tableRow'],
  toPM(n, ctx) {
    return node('tableRow', undefined, ctx.children(n as TableRow));
  },
  fromPM(n, ctx) {
    return { type: 'tableRow', children: ctx.blocks(n) as TableCell[] };
  },
  tiptap: [TiptapTableRow],
});

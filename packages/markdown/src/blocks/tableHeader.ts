import type { TableCell } from 'mdast';
import { TableHeader } from '@tiptap/extension-table';
import { defineBlock } from '../define';
import { formOf } from '../parse';
import { cellFromPM, cellToPM } from './tableCell';

/** A header-row cell (the first row of a GFM table). Output is the same mdast cell as a body cell. */
export const tableHeader = defineBlock({
  name: 'tableHeader',
  mdast: ['tableCell'],
  match: (n) => n.type === 'tableCell' && formOf(n).header === true,
  toPM(n, ctx) {
    return cellToPM(n as TableCell, 'tableHeader', ctx);
  },
  fromPM: cellFromPM,
  tiptap: [TableHeader],
});

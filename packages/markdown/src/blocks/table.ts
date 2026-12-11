import type { Table, TableRow } from 'mdast';
import { Table as TiptapTable } from '@tiptap/extension-table';
import { defineBlock } from '../define';
import { setForm } from '../parse';
import { node } from '../util';

type Align = 'left' | 'right' | 'center' | null;

/**
 * GFM table. Column alignment lives on every cell as `align` (Tiptap's own cell attribute)
 * and is read back from the header row, so adding or removing columns in the editor stays
 * consistent. Short rows are padded to the widest row, as GFM defines.
 */
export const table = defineBlock({
  name: 'table',
  mdast: ['table'],
  toPM(n, ctx) {
    const t = n as Table;
    const width = Math.max(t.align?.length ?? 0, ...t.children.map((r) => r.children.length));
    t.children.forEach((row, rowIndex) => {
      while (row.children.length < width) row.children.push({ type: 'tableCell', children: [] });
      setForm(row, { header: rowIndex === 0 });
      row.children.forEach((cell, col) => {
        setForm(cell, { header: rowIndex === 0, align: t.align?.[col] ?? null });
      });
    });
    return node('table', undefined, ctx.children(t));
  },
  fromPM(n, ctx) {
    const rows = ctx.blocks(n) as TableRow[];
    const headCells = n.content?.[0]?.content ?? [];
    const align: Align[] = headCells.map((cell) => {
      const a = cell.attrs?.align;
      return a === 'left' || a === 'right' || a === 'center' ? a : null;
    });
    return { type: 'table', align, children: rows };
  },
  tiptap: [TiptapTable.configure({ resizable: false })],
});

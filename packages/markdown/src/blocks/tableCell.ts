import type { PhrasingContent, TableCell } from 'mdast';
import { TableCell as TiptapTableCell } from '@tiptap/extension-table';
import { defineBlock } from '../define';
import type { FromPMContext, PMNode, ToPMContext } from '../define';
import { formOf } from '../parse';
import { node, textOf } from '../util';

const BR: PhrasingContent = { type: 'html', value: '<br>' };

function replaceBreaks(nodes: PhrasingContent[]): PhrasingContent[] {
  return nodes.map((child) => {
    if (child.type === 'break') return { ...BR };
    if ('children' in child) return { ...child, children: replaceBreaks(child.children as PhrasingContent[]) } as PhrasingContent;
    return child;
  });
}

/**
 * GFM cells hold inline content only. A PM cell holds blocks, so paragraphs are joined with
 * `<br>`, hard breaks become `<br>`, and any other block is flattened to its text.
 */
export function cellFromPM(n: PMNode, ctx: FromPMContext): TableCell {
  const parts: PhrasingContent[][] = [];
  for (const block of n.content ?? []) {
    const inline: PhrasingContent[] =
      block.type === 'paragraph'
        ? ctx.inline(block)
        : textOf(block)
          ? [{ type: 'text', value: textOf(block) }]
          : [];
    if (inline.length > 0) parts.push(inline);
  }
  const children = parts.flatMap((part, i) => (i === 0 ? part : [{ ...BR }, ...part]));
  return { type: 'tableCell', children: replaceBreaks(children) };
}

export function cellToPM(n: TableCell, type: string, ctx: ToPMContext): PMNode {
  const align = formOf(n).align ?? null;
  const inline = ctx.children(n);
  return node(type, { align }, [node('paragraph', undefined, inline)]);
}

/** A body cell. Header cells are `tableHeader` (tableHeader.ts). */
export const tableCell = defineBlock({
  name: 'tableCell',
  mdast: ['tableCell'],
  match: (n) => n.type === 'tableCell' && formOf(n).header !== true,
  toPM(n, ctx) {
    return cellToPM(n as TableCell, 'tableCell', ctx);
  },
  fromPM: cellFromPM,
  tiptap: [TiptapTableCell],
});

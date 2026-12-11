import type { PhrasingContent, TableCell } from 'mdast';
import { TableCell as TiptapTableCell } from '@tiptap/extension-table';
import type { FromPMContext, PMNode, ToPMContext } from '../define';
import { formOf } from '../parse';
import { node } from '../util';
import { definePhrasingBlock } from './phrasing';

const br = (): PhrasingContent => ({ type: 'html', value: '<br>' });

/** A GFM cell is one line: a newline inside text would end the row. */
function flatten(nodes: PhrasingContent[]): PhrasingContent[] {
  return nodes.map((child) => {
    if (child.type === 'break') return br();
    if (child.type === 'text') return child.value.includes('\n') ? { ...child, value: child.value.replace(/\s*\n\s*/g, ' ') } : child;
    if ('children' in child) return { ...child, children: flatten(child.children as PhrasingContent[]) } as PhrasingContent;
    return child;
  });
}

/** Text lines of a block that has no inline form in a cell: list items, code lines, quotes. */
function linesOf(block: PMNode): string[] {
  const own = block.type === 'paragraph' || block.type === 'heading' || block.type === 'codeBlock';
  if (own) {
    const text = (block.content ?? []).map(function walk(n: PMNode): string {
      return n.type === 'text' ? (n.text ?? '') : n.type === 'hardBreak' ? '\n' : (n.content ?? []).map(walk).join('');
    }).join('');
    return text.split('\n').filter((line) => line.trim() !== '');
  }
  return (block.content ?? []).flatMap(linesOf);
}

/**
 * GFM cells hold inline content only. A PM cell holds blocks, so paragraphs are joined with
 * `<br>`, hard breaks become `<br>`, and any other block (list, quote, code) is flattened to
 * its text lines, also joined with `<br>`.
 */
export function cellFromPM(n: PMNode, ctx: FromPMContext): TableCell {
  const parts: PhrasingContent[][] = [];
  for (const block of n.content ?? []) {
    const inline: PhrasingContent[] =
      block.type === 'paragraph'
        ? ctx.inline(block)
        : linesOf(block).flatMap((line, i): PhrasingContent[] => (i === 0 ? [] : [br()]).concat([{ type: 'text', value: line }]));
    if (inline.length > 0) parts.push(inline);
  }
  const children = parts.flatMap((part, i) => (i === 0 ? part : [br(), ...part]));
  return { type: 'tableCell', children: flatten(children) };
}

export function cellToPM(n: TableCell, type: string, ctx: ToPMContext): PMNode {
  const align = formOf(n).align ?? null;
  const inline = ctx.children(n);
  return node(type, { align }, [node('paragraph', undefined, inline)]);
}

/** A body cell. Header cells are `tableHeader` (tableHeader.ts). */
export const tableCell = definePhrasingBlock({
  name: 'tableCell',
  mdast: ['tableCell'],
  match: (n) => n.type === 'tableCell' && formOf(n).header !== true,
  toPM(n, ctx) {
    return cellToPM(n as TableCell, 'tableCell', ctx);
  },
  fromPM: cellFromPM,
  tiptap: [TiptapTableCell],
});

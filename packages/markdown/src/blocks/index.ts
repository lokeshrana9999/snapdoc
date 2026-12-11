/**
 * The block registry. Adding a block = one file in this folder + one line here.
 * Order matters only where `match` predicates overlap; they are written to be disjoint, so
 * today it is just reading order. `rawMarkdown` is also the codec's fallback for any mdast
 * node no block claims.
 */
import type { BlockDef } from '../define';
import { doc } from './doc';
import { paragraph } from './paragraph';
import { text } from './text';
import { heading } from './heading';
import { blockquote } from './blockquote';
import { bulletList } from './bulletList';
import { orderedList } from './orderedList';
import { listItem } from './listItem';
import { taskList } from './taskList';
import { taskItem } from './taskItem';
import { codeBlock } from './codeBlock';
import { horizontalRule } from './horizontalRule';
import { hardBreak } from './hardBreak';
import { image } from './image';
import { table } from './table';
import { tableRow } from './tableRow';
import { tableHeader } from './tableHeader';
import { tableCell } from './tableCell';
import { rawMarkdown } from './rawMarkdown';
import { rawInline } from './rawInline';

export const blocks: readonly BlockDef[] = [
  doc,
  paragraph,
  text,
  heading,
  blockquote,
  bulletList,
  orderedList,
  taskList,
  listItem,
  taskItem,
  codeBlock,
  horizontalRule,
  hardBreak,
  image,
  table,
  tableRow,
  tableHeader,
  tableCell,
  rawMarkdown,
  rawInline,
];

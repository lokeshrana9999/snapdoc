/**
 * The block registry.
 *
 * Extending: when is a new block "one file + one line"?
 *
 *  - One file in this folder + one line in `blocks` below is enough when the new block is a
 *    mdast node the stock parser already produces and the stock serializer already writes
 *    (a new container or leaf: it names its `mdast` types, `toPM`, `fromPM` and `tiptap`
 *    extension, as `blockquote.ts` or `codeBlock.ts` do). Nothing else is touched.
 *  - A block whose mdast node holds inline content (like paragraph, heading, table cells)
 *    declares it with `definePhrasingBlock` (./phrasing.ts) instead of `defineBlock`; the
 *    codec reads that to know `html` and reference nodes below it are inline. Still one file.
 *  - It ALSO needs a handler in `src/parse.ts` when the new syntax needs a remark plugin or a
 *    serializer rule that the stock options do not give (a new `remark-*` syntax extension in
 *    `parser`/`stringifier`, a custom `handlers` entry for output, or a source-form hint that
 *    `annotate()` must record from the source text, as for list markers and link forms).
 *    The codec core (`codec.ts`) never changes for a block.
 *  - A new MARK is the same story in `../marks`; its position in that list must equal the
 *    schema order (test/extensions.test.ts checks it).
 *
 * Order matters only where `match` predicates overlap; they are written to be disjoint, so
 * today it is just reading order. `flow` (the reserved `snapdoc-flow` fence) and `codeBlock`
 * share the mdast `code` type; `codeBlock` excludes exactly the reserved case, and `flow` sits
 * right before it. `rawMarkdown` is also the codec's fallback for any mdast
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
import { flow } from './flow';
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
  flow,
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

import { defineBlock } from '../define';
import type { BlockDef } from '../define';

/**
 * A block whose mdast node holds inline (phrasing) children: paragraph, heading, table cell.
 * The codec uses this to know that `html` and reference nodes below it are inline (so they
 * become `rawInline`, not `rawMarkdown`). Mark wrappers (strong, emphasis, delete, link) are
 * phrasing parents too, but the codec reads those from the mark registry.
 *
 * This is the package-local stand-in for a `phrasing?: boolean` field on `BlockDef`.
 */
export interface PhrasingBlockDef extends BlockDef {
  phrasing: true;
}

export function definePhrasingBlock(def: BlockDef): PhrasingBlockDef {
  return { ...defineBlock(def), phrasing: true };
}

export function isPhrasingBlock(def: BlockDef): def is PhrasingBlockDef {
  return (def as { phrasing?: boolean }).phrasing === true;
}

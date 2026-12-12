/**
 * Which items get drawn, and as what. The single decision used by compose()/drawItems() and
 * by the Konva adapter, so the editor and every export agree.
 *
 * - unknown type: not drawn (kept in the layer untouched);
 * - known type that passes its schema: drawn as is;
 * - schema failure: the tool's `failClosed` decides (blur draws a SOLID box when the item still
 *   has a usable box: a redaction may never leave the pixels visible); tools without it: not drawn.
 */
import type { EditItem } from '@snapdoc/contracts';
import { getTool } from './registry';
import { SOLID_FILL } from './tools/blur';

export { SOLID_FILL };

/** The item to hand to the tool's draw()/bounds(), or null when nothing should be drawn. */
export function drawableItem(item: EditItem): EditItem | null {
  const tool = getTool(item.type);
  if (!tool) return null;
  if (tool.schema.safeParse(item).success) return item;
  return tool.failClosed ? tool.failClosed(item) : null;
}

export function isDrawable(item: EditItem): boolean {
  return drawableItem(item) !== null;
}

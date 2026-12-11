/**
 * Which items get drawn, and as what. The single decision used by compose()/drawItems() and
 * by the Konva adapter, so the editor and every export agree.
 *
 * - unknown type: not drawn (kept in the layer untouched);
 * - known type that passes its schema: drawn as is;
 * - `blur` that fails its schema but still has a usable box: drawn as a SOLID box. A redaction
 *   must fail closed: a malformed or newer-build blur may never leave the pixels visible;
 * - any other schema failure: not drawn.
 */
import type { Box, EditItem } from '@snapdoc/contracts';
import { getTool } from './registry';
import { SOLID_FILL } from './tools/blur';

export { SOLID_FILL };

function usableBox(value: unknown): Box | null {
  if (typeof value !== 'object' || value === null) return null;
  const { x, y, w, h } = value as Record<string, unknown>;
  if (
    typeof x !== 'number' || typeof y !== 'number' || typeof w !== 'number' || typeof h !== 'number' ||
    !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h) ||
    w === 0 || h === 0
  ) {
    return null;
  }
  return { x: w < 0 ? x + w : x, y: h < 0 ? y + h : y, w: Math.abs(w), h: Math.abs(h) };
}

/** The item to hand to the tool's draw()/bounds(), or null when nothing should be drawn. */
export function drawableItem(item: EditItem): EditItem | null {
  const tool = getTool(item.type);
  if (!tool) return null;
  if (tool.schema.safeParse(item).success) return item;
  if (item.type === 'blur') {
    const box = usableBox((item as { box?: unknown }).box);
    if (box) return { id: String(item.id ?? 'blur'), type: 'blur', box, mode: 'solid' };
  }
  return null;
}

export function isDrawable(item: EditItem): boolean {
  return drawableItem(item) !== null;
}

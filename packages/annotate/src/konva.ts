/**
 * Konva adapter (`@snapdoc/annotate/konva`).
 *
 * Konva is used for interaction only (hit-testing, drag, Transformer handles). Pixels come
 * from the tool's own draw(), called here on Konva's native context, so the editor and
 * compose() cannot drift. Items live in native image px; a shape sits at (0,0) with scale 1
 * and the Stage carries zoom. During a drag or transform Konva moves/scales the shape; the
 * `commit*` helpers fold that back into the item and reset the shape to identity.
 *
 * What a shape draws is decided by drawableItem(), the same function compose() uses (a
 * malformed blur with a usable box is drawn as a solid box, unknown types are not drawn).
 *
 * The base image shape and the item shapes MUST live in one Konva.Layer: mosaic and
 * transparent-source handling use clearRect on that layer's canvas, which would punch holes
 * if the image sat on a different layer below.
 */
import Konva from 'konva';
import type { Box, EditItem, Pt } from '@snapdoc/contracts';
import type { Ctx2D, DrawEnv } from './define';
import { drawBase } from './compose';
import { drawableItem } from './drawable';
import { getTool } from './registry';
import type { AnyTool } from './registry';

const ITEM_ATTR = 'snapdocItem';
const ENV_ATTR = 'snapdocEnv';
export const ITEM_NAME = 'snapdoc-item';

/** Minimum hit-stroke half-width in native px, so thin arrows/outlines stay clickable. */
const MIN_HIT_PAD = 6;
const SCALE_EPS = 1e-9;

function toBoxClientRect(b: Box): { x: number; y: number; width: number; height: number } {
  return { x: b.x, y: b.y, width: b.w, height: b.h };
}

/**
 * The item a shape draws. Cast for convenience: on a shape that was not made by
 * createItemShape (base image, Transformer, ...) this is undefined at runtime. Use
 * tryGetShapeItem()/isItemShape() when that can happen.
 */
export function getShapeItem(shape: Konva.Shape): EditItem {
  return shape.getAttr(ITEM_ATTR) as EditItem;
}

export function tryGetShapeItem(shape: Konva.Node): EditItem | null {
  return (shape.getAttr(ITEM_ATTR) as EditItem | undefined) ?? null;
}

export function isItemShape(shape: Konva.Node): boolean {
  return tryGetShapeItem(shape) !== null;
}

function getShapeEnv(shape: Konva.Shape): DrawEnv {
  return shape.getAttr(ENV_ATTR) as DrawEnv;
}

/** Item as drawn (fail-closed blur substituted) plus its tool; null for non-item shapes. */
function drawnOf(shape: Konva.Shape): { tool: AnyTool; item: EditItem } | null {
  const stored = tryGetShapeItem(shape);
  if (!stored) return null;
  const item = drawableItem(stored);
  if (!item) return null;
  const tool = getTool(item.type);
  return tool ? { tool, item } : null;
}

/**
 * Konva shape for one item. Returns null for items that are not drawable (unknown type or
 * schema failure other than a fail-closed blur); callers keep those in the layer, they just
 * have no shape.
 */
export function createItemShape(item: EditItem, env: DrawEnv): Konva.Shape | null {
  if (!drawableItem(item)) return null;
  const shape = new Konva.Shape({
    id: item.id,
    name: ITEM_NAME,
    draggable: true,
    // Konva sizes selection/Transformer boxes from this; local space == native image px.
    selfRectFunc: (s: Konva.Shape) => {
      const d = drawnOf(s);
      return d
        ? toBoxClientRect(d.tool.bounds(d.item, getShapeEnv(s)))
        : { x: 0, y: 0, width: 0, height: 0 };
    },
    sceneFunc(context, s) {
      const d = drawnOf(s);
      if (d) d.tool.draw(context._context as unknown as Ctx2D, d.item, getShapeEnv(s));
    },
    hitFunc(context, s) {
      const d = drawnOf(s);
      if (!d) return;
      const b = d.tool.bounds(d.item, getShapeEnv(s));
      const styleWidth = (d.item as { style?: { width?: number } }).style?.width ?? 0;
      const pad = Math.max(MIN_HIT_PAD, styleWidth / 2);
      context.beginPath();
      context.rect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
      context.closePath();
      context.fillShape(s);
    },
  });
  shape.setAttr(ITEM_ATTR, item);
  shape.setAttr(ENV_ATTR, env);
  return shape;
}

/**
 * Replace the item a shape draws (after an inspector change, undo, ...). If the new item is
 * not drawable the shape simply paints nothing until it is replaced again.
 */
export function setShapeItem(shape: Konva.Shape, item: EditItem): void {
  shape.setAttr(ITEM_ATTR, item);
  resetShapeTransform(shape);
  shape.getLayer()?.batchDraw();
}

function resetShapeTransform(shape: Konva.Shape): void {
  shape.position({ x: 0, y: 0 });
  shape.scale({ x: 1, y: 1 });
  shape.rotation(0);
}

/**
 * Konva shape that paints the original image through the same drawBase() compose() uses.
 * Not listening: it never takes hits from the annotations above it. Add it to the SAME
 * layer as the item shapes (see file header).
 */
export function createBaseShape(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  image: any,
  width: number,
  height: number,
): Konva.Shape {
  return new Konva.Shape({
    name: 'snapdoc-base',
    listening: false,
    selfRectFunc: () => ({ x: 0, y: 0, width, height }),
    sceneFunc(context) {
      drawBase(context._context as unknown as Ctx2D, image);
    },
  });
}

/**
 * Fold a drag (position) or Transformer (scale) result back into the item and reset the
 * shape to identity. Box tools get resize() (flips and zero sizes come out as a positive
 * box of at least 1 px); everything else is translated. Rotation is not supported by the
 * model; it is ignored. An item that only draws thanks to fail-closed handling (a malformed
 * blur) is first replaced by the item as drawn, so editing repairs it.
 *
 * Throws on a shape that was not made by createItemShape (programmer error).
 */
export function commitTransform(shape: Konva.Shape): EditItem {
  const d = drawnOf(shape);
  if (!d) throw new Error('commitTransform: not an annotation shape');
  const { tool } = d;
  const env = getShapeEnv(shape);
  const stored = getShapeItem(shape);
  const item = tool.schema.safeParse(stored).success ? stored : d.item;
  const px = shape.x();
  const py = shape.y();
  const sx = shape.scaleX();
  const sy = shape.scaleY();
  let next: EditItem;
  if (tool.handles === 'box' && tool.resize && (Math.abs(sx - 1) > SCALE_EPS || Math.abs(sy - 1) > SCALE_EPS)) {
    const b = tool.bounds(item, env);
    const x0 = px + b.x * sx;
    const y0 = py + b.y * sy;
    const x1 = px + (b.x + b.w) * sx;
    const y1 = py + (b.y + b.h) * sy;
    // A flip (negative scale) just swaps the edges; tool.resize() enforces a minimum size.
    const box: Box = {
      x: Math.min(x0, x1),
      y: Math.min(y0, y1),
      w: Math.abs(x1 - x0),
      h: Math.abs(y1 - y0),
    };
    next = tool.resize(item, box);
  } else if (px !== 0 || py !== 0) {
    next = tool.translate(item, px, py);
  } else {
    next = item;
  }
  shape.setAttr(ITEM_ATTR, next);
  resetShapeTransform(shape);
  shape.getLayer()?.batchDraw();
  return next;
}

/** Endpoint-handle drag for 'line' tools: new endpoints in native px. */
export function commitPoints(shape: Konva.Shape, from: Pt, to: Pt): EditItem {
  const d = drawnOf(shape);
  if (!d) throw new Error('commitPoints: not an annotation shape');
  if (!d.tool.setPoints) throw new Error(`${d.tool.type} has no endpoints`);
  const next = d.tool.setPoints(getShapeItem(shape), from, to);
  shape.setAttr(ITEM_ATTR, next);
  resetShapeTransform(shape);
  shape.getLayer()?.batchDraw();
  return next;
}

/** Current endpoints of a line item, accounting for an in-flight drag offset. */
export function currentPoints(shape: Konva.Shape): [Pt, Pt] | null {
  const d = drawnOf(shape);
  if (!d?.tool.getPoints) return null;
  const [a, b] = d.tool.getPoints(d.item);
  return [
    { x: a.x + shape.x(), y: a.y + shape.y() },
    { x: b.x + shape.x(), y: b.y + shape.y() },
  ];
}

/** Whether Transformer anchors make sense for this shape (box tools). False for non-item shapes. */
export function usesTransformer(shape: Konva.Shape): boolean {
  return drawnOf(shape)?.tool.handles === 'box';
}

/**
 * Bounds of the shape's current item in native px (selection outlines, inline text editor).
 * For a shape that is not a drawable item it falls back to Konva's client rect.
 */
export function itemBounds(shape: Konva.Shape): Box {
  const d = drawnOf(shape);
  if (!d) {
    const r = shape.getClientRect({ skipTransform: false, relativeTo: shape.getLayer() ?? undefined });
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }
  const b = d.tool.bounds(d.item, getShapeEnv(shape));
  return { x: b.x + shape.x(), y: b.y + shape.y(), w: b.w, h: b.h };
}

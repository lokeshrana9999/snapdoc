/**
 * Keeps the Konva shapes of the content layer in step with the layer's items.
 *
 * Shapes come only from createItemShape() (their pixels are the tool's own draw()). Items
 * are immutable, so "changed" is an identity check; unknown or invalid items have no shape
 * and stay untouched in the store. A drag or transform is folded back into the item with
 * commitTransform() when it ends: one history entry per gesture.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react';
import type Konva from 'konva';
import {
  commitTransform,
  createBaseShape,
  createItemShape,
  getShapeItem,
  itemBounds,
  setShapeItem,
} from '@snapdoc/annotate/konva';
import type { EditItem } from '@snapdoc/contracts';
import type { EditorStore } from './store';
import { SELECT, stageWindow } from './store';
import type { ImageAssets } from './useImageAssets';
import { clampDragOffset } from './view';

export type ShapeMap = Map<string, Konva.Shape>;

function wire(shape: Konva.Shape, store: EditorStore, setMoving: (moving: boolean) => void): void {
  const commit = () => {
    const next = commitTransform(shape);
    store.getState().updateItem(shape.id(), () => next);
    setMoving(false);
  };
  // Keep a grabbable part of the item inside the visible window while dragging.
  shape.dragBoundFunc((pos) => {
    const stage = shape.getStage();
    if (!stage) return pos;
    const s = stage.scaleX();
    const win = stageWindow(store.getState().history.present, false);
    const ib = itemBounds(shape);
    const base = { x: ib.x - shape.x(), y: ib.y - shape.y(), w: ib.w, h: ib.h };
    const p = clampDragOffset(
      base,
      { x: (pos.x - stage.x()) / s, y: (pos.y - stage.y()) / s },
      win,
      Math.max(8, 16 / s),
    );
    return { x: p.x * s + stage.x(), y: p.y * s + stage.y() };
  });
  shape.on('dragstart transformstart', () => setMoving(true));
  shape.on('dragend transformend', commit);
  shape.on('dblclick dbltap', () => {
    const st = store.getState();
    if (st.tool === SELECT && (getShapeItem(shape) as EditItem).type === 'text') st.startTextEdit(shape.id());
  });
  shape.on('mouseenter', () => {
    const container = shape.getStage()?.container();
    if (container && store.getState().tool === SELECT) container.style.cursor = 'move';
  });
  shape.on('mouseleave', () => {
    const container = shape.getStage()?.container();
    if (container) container.style.cursor = '';
  });
}

export function useItemShapes(
  layerRef: RefObject<Konva.Layer | null>,
  assets: ImageAssets,
  store: EditorStore,
  items: readonly EditItem[],
  editingId: string | null,
  setMoving: (moving: boolean) => void,
): RefObject<ShapeMap> {
  const shapes = useRef<ShapeMap>(new Map());

  // The original image, always at the bottom and never listening.
  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const base = createBaseShape(assets.image, assets.info.width, assets.info.height);
    layer.add(base);
    base.moveToBottom();
    layer.batchDraw();
    return () => {
      base.destroy();
    };
  }, [layerRef, assets]);

  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const map = shapes.current;
    const alive = new Set<string>();
    for (const item of items) {
      let shape = map.get(item.id);
      if (shape) {
        if (getShapeItem(shape) !== item) setShapeItem(shape, item);
      } else {
        const created = createItemShape(item, assets.env);
        if (!created) continue; // unknown type or failing schema: kept in the layer, not drawn
        shape = created;
        wire(shape, store, setMoving);
        layer.add(shape);
        map.set(item.id, shape);
      }
      shape.moveToTop(); // array order is z-order
      shape.visible(item.id !== editingId); // the textarea stands in while editing
      alive.add(item.id);
    }
    for (const [id, shape] of map) {
      if (!alive.has(id)) {
        // A shape destroyed mid-drag (eg undo) never fires dragend: don't leave handles hidden.
        shape.off();
        shape.destroy();
        map.delete(id);
        setMoving(false);
      }
    }
    layer.batchDraw();
  }, [layerRef, assets.env, items, editingId, store, setMoving]);

  useLayoutEffect(() => {
    const map = shapes.current;
    return () => {
      for (const shape of map.values()) shape.destroy();
      map.clear();
      setMoving(false);
    };
  }, [assets.env]);

  return shapes;
}

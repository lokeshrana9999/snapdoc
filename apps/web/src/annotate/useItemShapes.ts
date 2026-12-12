/**
 * Keeps the Konva shapes of the content layer in step with the layer's items.
 *
 * Shapes come only from createItemShape() (their pixels are the tool's own draw()). Items
 * are immutable, so "changed" is an identity check; unknown or invalid items have no shape
 * and stay untouched in the store. A drag or transform is folded back into the item with
 * commitTransform() when it ends: one history entry per gesture.
 *
 * Reconciling does only the work the change needs: a shape is touched when its item object
 * changed, the z-order is rewritten only when the order of the shapes changed (shapeOrder.ts),
 * and the layer is drawn once.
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
import { isOpaqueSource } from './opaqueSource';
import { planOrder } from './shapeOrder';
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

/** Run `task` when the browser is idle (a timer where requestIdleCallback does not exist). Returns the cancel. */
function whenIdle(task: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(task, { timeout: 2000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(task, 200);
  return () => window.clearTimeout(id);
}

export function useItemShapes(
  layerRef: RefObject<Konva.Layer | null>,
  baseLayerRef: RefObject<Konva.Layer | null>,
  assets: ImageAssets,
  store: EditorStore,
  items: readonly EditItem[],
  editingId: string | null,
  setMoving: (moving: boolean) => void,
): RefObject<ShapeMap> {
  const shapes = useRef<ShapeMap>(new Map());
  /** Ids that have a shape, bottom to top, as of the last reconcile. */
  const order = useRef<string[]>([]);

  // The original image, always at the bottom and never listening.
  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const base = createBaseShape(assets.image, assets.info.width, assets.info.height);
    layer.add(base);
    base.moveToBottom();
    layer.batchDraw();
    // Annotations then redraw without repainting the screenshot. That is only safe when no pixel
    // of the original is transparent: a blur over a transparent source clears the pixels under it
    // on its own layer (see opaqueSource.ts), which on a separate layer would show the original.
    const own = baseLayerRef.current;
    let cancelled = false;
    const cancelIdle = own
      ? whenIdle(() => {
          if (cancelled) return;
          let opaque = false;
          try {
            opaque = isOpaqueSource(assets.env.source);
          } catch {
            opaque = false; // pixels unreadable: stay on the shared layer
          }
          if (!opaque) return;
          base.moveTo(own);
          base.moveToBottom();
          layer.batchDraw();
          own.batchDraw();
        })
      : () => {};
    return () => {
      cancelled = true;
      cancelIdle();
      base.destroy();
    };
  }, [layerRef, baseLayerRef, assets]);

  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const map = shapes.current;
    const sequence: string[] = [];
    const created = new Set<string>();
    let dirty = false;
    for (const item of items) {
      let shape = map.get(item.id);
      if (shape) {
        if (getShapeItem(shape) !== item) {
          setShapeItem(shape, item); // draws the layer itself
          dirty = true;
        }
      } else {
        const made = createItemShape(item, assets.env);
        if (!made) continue; // unknown type or failing schema: kept in the layer, not drawn
        shape = made;
        wire(shape, store, setMoving);
        layer.add(shape);
        map.set(item.id, shape);
        created.add(item.id);
        dirty = true;
      }
      const visible = item.id !== editingId; // the textarea stands in while editing
      if (shape.visible() !== visible) {
        shape.visible(visible);
        dirty = true;
      }
      sequence.push(item.id);
    }
    if (map.size !== sequence.length) {
      const alive = new Set(sequence);
      for (const [id, shape] of map) {
        if (!alive.has(id)) {
          // A shape destroyed mid-drag (eg undo) never fires dragend: don't leave handles hidden.
          shape.off();
          shape.destroy();
          map.delete(id);
          setMoving(false);
          dirty = true;
        }
      }
    }
    // Array order is z-order. Rewrite it only if the order itself changed.
    if (planOrder(order.current, sequence, created) === 'rewrite') {
      for (const id of sequence) map.get(id)?.moveToTop();
      dirty = true;
    }
    order.current = sequence;
    if (dirty) layer.batchDraw();
  }, [layerRef, assets.env, items, editingId, store, setMoving]);

  // A slider drag previews its value on the shape without touching the store (dragPreview.ts).
  useLayoutEffect(() => {
    const preview = store.getState().preview;
    let shown: string | null = null;
    const sync = () => {
      const entry = preview.get();
      const map = shapes.current;
      if (shown !== null && entry?.id !== shown) {
        // The preview ended (committed or dropped): the committed item is the truth again.
        const shape = map.get(shown);
        const committed = store.getState().history.present.items.find((i) => i.id === shown);
        if (shape && committed && getShapeItem(shape) !== committed) setShapeItem(shape, committed);
        shown = null;
      }
      if (entry) {
        const shape = map.get(entry.id);
        if (shape) {
          setShapeItem(shape, entry.item);
          shown = entry.id;
        }
      }
    };
    return preview.subscribe(sync);
  }, [store]);

  useLayoutEffect(() => {
    const map = shapes.current;
    return () => {
      for (const shape of map.values()) shape.destroy();
      map.clear();
      order.current = [];
      setMoving(false);
    };
  }, [assets.env]);

  return shapes;
}

/**
 * Draw-by-drag. The gesture runs on window listeners so it survives leaving the stage, in
 * native image px (pointer -> stage transform), clamped to the visible window (the crop
 * window). While dragging, a draft shape built from the tool's own create() previews the
 * result; on release the item is added as one history step.
 *
 * One gesture at a time: a second pointer (another finger) is ignored until the first ends.
 */
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type Konva from 'konva';
import { getTool } from '@snapdoc/annotate';
import { createItemShape, setShapeItem } from '@snapdoc/annotate/konva';
import type { Box, Pt } from '@snapdoc/contracts';
import { creationDefaults, newId, SELECT, stageWindow, type EditorStore } from './store';
import type { ImageAssets } from './useImageAssets';

const DRAFT_ID = '__draft__';

export function clampToBox(p: Pt, box: Box): Pt {
  return {
    x: Math.min(Math.max(p.x, box.x), box.x + box.w),
    y: Math.min(Math.max(p.y, box.y), box.y + box.h),
  };
}

/** Pointer position in native image px, unclamped. */
export function pointerToNative(stage: Konva.Stage, evt: { clientX: number; clientY: number }): Pt {
  const rect = stage.container().getBoundingClientRect();
  return {
    x: (evt.clientX - rect.left - stage.x()) / stage.scaleX(),
    y: (evt.clientY - rect.top - stage.y()) / stage.scaleY(),
  };
}

export function insideBox(p: Pt, box: Box): boolean {
  return p.x >= box.x && p.y >= box.y && p.x <= box.x + box.w && p.y <= box.y + box.h;
}

export function useCreateGesture(
  store: EditorStore,
  assets: ImageAssets,
  stageRef: RefObject<Konva.Stage | null>,
  layerRef: RefObject<Konva.Layer | null>,
): (evt: PointerEvent) => void {
  /** Tears down the running gesture (listeners and draft), if any. */
  const abort = useRef<(() => void) | null>(null);
  useEffect(() => () => abort.current?.(), []);

  return useCallback(
    (down: PointerEvent) => {
      if (abort.current || !down.isPrimary) return;
      const stage = stageRef.current;
      const layerNode = layerRef.current;
      const state = store.getState();
      const tool = getTool(state.tool);
      if (!stage || !layerNode || !tool) return;
      // Creation is only possible inside the window the user can see.
      const win = stageWindow(state.history.present, false);
      const start = pointerToNative(stage, down);
      if (!insideBox(start, win)) return;
      const defaults = creationDefaults(state.history.present, state.drawColor, state.preset);
      const items = state.history.present.items;
      const from = start;
      let to = from;
      let draft: Konva.Shape | null = null;

      const preview = () => {
        const item = tool.create({ id: DRAFT_ID, from, to, defaults, items });
        if (!item) {
          draft?.visible(false);
        } else if (draft) {
          setShapeItem(draft, item);
          draft.visible(true);
        } else {
          draft = createItemShape(item, assets.env);
          if (draft) {
            draft.listening(false);
            draft.draggable(false);
            layerNode.add(draft);
          }
        }
        layerNode.batchDraw();
      };

      const finish = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        draft?.destroy();
        draft = null;
        layerNode.batchDraw();
        abort.current = null;
      };
      const move = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId) return;
        to = clampToBox(pointerToNative(stage, e), win);
        preview();
      };
      const up = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId) return;
        const end = clampToBox(pointerToNative(stage, e), win);
        finish();
        const id = newId();
        const item = tool.create({ id, from, to: end, defaults, items: store.getState().history.present.items });
        if (!item) return; // a click or a too-small drag means nothing for this tool
        const isText = item.type === 'text';
        // Text is created and typed as one undo step: the textarea opens right away.
        store.getState().addItem(item, isText ? { coalesce: `create:${id}`, window: Infinity } : undefined);
        if (!e.shiftKey) store.getState().setTool(SELECT); // Shift keeps the tool for the next shape
        if (isText) store.getState().startTextEdit(id, true);
      };
      const cancel = (e: PointerEvent) => {
        if (e.pointerId === down.pointerId) finish();
      };

      abort.current = finish;
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
    },
    [store, assets, stageRef, layerRef],
  );
}

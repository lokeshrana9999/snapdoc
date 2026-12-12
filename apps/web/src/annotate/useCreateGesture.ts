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
import { createFrameBatch } from './frameBatch';
import { creationDefaults, newId, stageWindow, type EditorStore } from './store';
import type { ImageAssets } from './useImageAssets';

const DRAFT_ID = '__draft__';

export function clampToBox(p: Pt, box: Box): Pt {
  return {
    x: Math.min(Math.max(p.x, box.x), box.x + box.w),
    y: Math.min(Math.max(p.y, box.y), box.y + box.h),
  };
}

/**
 * Pointer position in native image px, unclamped. A gesture passes the container rectangle it
 * read once at pointer-down; without one it is read here (a forced layout per call).
 */
export function pointerToNative(
  stage: Konva.Stage,
  evt: { clientX: number; clientY: number },
  rect: { left: number; top: number } = stage.container().getBoundingClientRect(),
): Pt {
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
      // The workspace does not move during a gesture: read its rectangle once, not per pointermove.
      const rect = stage.container().getBoundingClientRect();
      const start = pointerToNative(stage, down, rect);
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

      // The preview is built once per frame from the newest pointer position; the release builds
      // the final item from its own coordinates, so a move still waiting for its frame loses nothing.
      const frames = createFrameBatch<{ clientX: number; clientY: number }>((moves) => {
        to = clampToBox(pointerToNative(stage, moves[moves.length - 1]!, rect), win);
        preview();
      });

      const finish = () => {
        frames.cancel();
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
        frames.push({ clientX: e.clientX, clientY: e.clientY });
      };
      const up = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId) return;
        const end = clampToBox(pointerToNative(stage, e, rect), win);
        finish();
        const id = newId();
        const item = tool.create({ id, from, to: end, defaults, items: store.getState().history.present.items });
        if (!item) return; // a click or a too-small drag means nothing for this tool
        // One store update: the item, back to Select (Shift keeps the tool for the next shape), the text editor.
        store.getState().createItem(item, { keepTool: e.shiftKey });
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

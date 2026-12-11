/**
 * Draw-by-drag. The gesture runs on window listeners so it survives leaving the stage, in
 * native image px (pointer -> stage transform). While dragging, a draft shape built from the
 * tool's own create() previews the result; on release the item is added as one history step.
 */
import { useCallback, type RefObject } from 'react';
import type Konva from 'konva';
import { getTool } from '@snapdoc/annotate';
import { createItemShape, setShapeItem } from '@snapdoc/annotate/konva';
import type { Pt } from '@snapdoc/contracts';
import { creationDefaults, newId, SELECT, type EditorStore } from './store';
import type { ImageAssets } from './useImageAssets';

const DRAFT_ID = '__draft__';

/** Pointer position in native image px, clamped to the image. */
export function pointerToNative(stage: Konva.Stage, evt: { clientX: number; clientY: number }, w: number, h: number): Pt {
  const rect = stage.container().getBoundingClientRect();
  const x = (evt.clientX - rect.left - stage.x()) / stage.scaleX();
  const y = (evt.clientY - rect.top - stage.y()) / stage.scaleY();
  return { x: Math.min(Math.max(x, 0), w), y: Math.min(Math.max(y, 0), h) };
}

export function useCreateGesture(
  store: EditorStore,
  assets: ImageAssets,
  stageRef: RefObject<Konva.Stage | null>,
  layerRef: RefObject<Konva.Layer | null>,
): (evt: PointerEvent) => void {
  return useCallback(
    (down: PointerEvent) => {
      const stage = stageRef.current;
      const layerNode = layerRef.current;
      const state = store.getState();
      const tool = getTool(state.tool);
      if (!stage || !layerNode || !tool) return;
      const { width, height } = assets.info;
      const defaults = creationDefaults(state.history.present, state.drawColor);
      const from = pointerToNative(stage, down, width, height);
      let to = from;
      let draft: Konva.Shape | null = null;

      const preview = () => {
        const item = tool.create({ id: DRAFT_ID, from, to, defaults });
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

      const move = (e: PointerEvent) => {
        to = pointerToNative(stage, e, width, height);
        preview();
      };
      const end = (e: PointerEvent, commit: boolean) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        draft?.destroy();
        layerNode.batchDraw();
        if (!commit) return;
        const id = newId();
        const item = tool.create({ id, from, to: pointerToNative(stage, e, width, height), defaults });
        if (!item) return; // a click or a too-small drag means nothing for this tool
        const isText = item.type === 'text';
        // Text is created and typed as one undo step: the textarea opens right away.
        store.getState().addItem(item, isText ? { coalesce: `create:${id}`, window: Infinity } : undefined);
        if (!e.shiftKey) store.getState().setTool(SELECT); // Shift keeps the tool for the next shape
        if (isText) store.getState().startTextEdit(id, true);
      };
      const up = (e: PointerEvent) => end(e, true);
      const cancel = (e: PointerEvent) => end(e, false);

      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
    },
    [store, assets, stageRef, layerRef],
  );
}

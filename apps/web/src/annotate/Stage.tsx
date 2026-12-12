/**
 * The editing surface: a Konva stage that fills the whole workspace (so handles at the image
 * edge can be grabbed), the image window centred in it over a CSS checkerboard.
 *
 * Konva owns interaction only. Every item is a shape from createItemShape(), whose pixels
 * are the tool's own draw(); the stage transform is the zoom/pan, so items stay in native px.
 * Outside crop mode the content layer is clipped to the crop window.
 *
 * Wheel zoom/pan and middle-button pan arrive at 60 to 240 events a second: they are collected
 * and published to the store once per animation frame (frameBatch.ts), in order.
 */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Layer, Stage } from 'react-konva';
import type Konva from 'konva';
import { ITEM_NAME, usesTransformer } from '@snapdoc/annotate/konva';
import { CropNodes } from './CropOverlay';
import { createFrameBatch } from './frameBatch';
import { Handles } from './Handles';
import { SuggestionNodes } from './RedactionPanel';
import { TextOverlay } from './TextOverlay';
import { CROP, pendingSuggestions, SELECT, stageWindow, type ViewOp } from './store';
import { useEditor, useEditorStore, useLayer } from './useEditor';
import type { ImageAssets } from './useImageAssets';
import { useCreateGesture } from './useCreateGesture';
import { useItemShapes } from './useItemShapes';
import { resolveView, stagePosition } from './view';
import { perfRender } from '../perf';

const CHECKERBOARD: React.CSSProperties = {
  backgroundColor: '#fff',
  backgroundImage:
    'conic-gradient(#d4d4d8 25%, transparent 0 50%, #d4d4d8 0 75%, transparent 0)',
  backgroundSize: '16px 16px',
};

export const EditorStage = memo(function EditorStage({ assets }: { assets: ImageAssets }) {
  perfRender('EditorStage');
  const store = useEditorStore();
  const layer = useLayer();
  const tool = useEditor((s) => s.tool);
  const selectedId = useEditor((s) => s.selectedId);
  const editing = useEditor((s) => s.editing);
  const viewport = useEditor((s) => s.viewport);
  const viewState = useEditor((s) => s.view);
  const cropDraft = useEditor((s) => s.cropDraft);
  const redaction = useEditor((s) => s.redaction);
  const suggestions = useMemo(() => pendingSuggestions(redaction, layer), [redaction, layer]);

  const wrapRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage>(null);
  const baseRef = useRef<Konva.Layer>(null);
  const contentRef = useRef<Konva.Layer>(null);
  const trRef = useRef<Konva.Transformer>(null);
  const [moving, setMoving] = useState(false);

  const cropMode = tool === CROP;
  const win = stageWindow(layer, cropMode);
  const view = resolveView(viewport, win, viewState);
  const pos = stagePosition(view, win);
  const editingItem = editing ? layer.items.find((i) => i.id === editing.id) : undefined;
  const selected = tool === SELECT && !editing ? layer.items.find((i) => i.id === selectedId) : undefined;

  const shapes = useItemShapes(contentRef, baseRef, assets, store, layer.items, editing?.id ?? null, setMoving);
  const startGesture = useCreateGesture(store, assets, stageRef, contentRef);

  // Transformer follows the selected box item (after the shapes were reconciled above). It is
  // refreshed when the selected item itself changes (a new object), not for edits to other items.
  useLayoutEffect(() => {
    const tr = trRef.current;
    if (!tr) return;
    const shape = selected ? shapes.current.get(selected.id) : undefined;
    tr.nodes(shape && usesTransformer(shape) ? [shape] : []);
    tr.forceUpdate();
    tr.getLayer()?.batchDraw();
  }, [selected, shapes, cropMode, assets.env]);

  useEffect(() => {
    const container = stageRef.current?.container();
    if (container) container.style.cursor = tool === SELECT || tool === CROP ? '' : 'crosshair';
  }, [tool]);

  // Workspace size, Ctrl+wheel zoom (also pinch), wheel pan and middle-button pan.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    /** The workspace rectangle, read at most once per frame (a wheel burst asks for it per event). */
    let rect: DOMRect | null = null;
    const batch = createFrameBatch<ViewOp>((ops) => {
      rect = null;
      store.getState().applyViewOps(ops);
    });
    const measure = () => store.getState().setViewport({ w: Math.round(el.clientWidth), h: Math.round(el.clientHeight) });
    const ro = new ResizeObserver(() => {
      rect = null;
      measure();
    });
    ro.observe(el);
    measure();
    const onWheel = (e: WheelEvent) => {
      e.preventDefault(); // must stay synchronous (and the listener non-passive): the page must not scroll or zoom
      if (e.ctrlKey || e.metaKey) {
        rect ??= el.getBoundingClientRect();
        batch.push({ kind: 'zoom', factor: Math.exp(-e.deltaY * 0.0015), anchor: { x: e.clientX - rect.left, y: e.clientY - rect.top } });
      } else {
        batch.push({ kind: 'pan', dx: -e.deltaX, dy: -e.deltaY });
      }
    };
    let stopPan: (() => void) | null = null;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 1 || stopPan) return; // one pan at a time
      e.preventDefault();
      let last = { x: e.clientX, y: e.clientY };
      const move = (m: PointerEvent) => {
        if (m.pointerId !== e.pointerId) return;
        batch.push({ kind: 'pan', dx: m.clientX - last.x, dy: m.clientY - last.y });
        last = { x: m.clientX, y: m.clientY };
      };
      const up = (u: PointerEvent) => {
        if (u.pointerId === e.pointerId) stopPan?.();
      };
      stopPan = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        stopPan = null;
        batch.flush(); // the last movement must not wait for a frame
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('pointerdown', onDown);
    return () => {
      stopPan?.();
      batch.cancel();
      ro.disconnect();
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerdown', onDown);
    };
  }, [store]);

  const onPointerDown = (e: Konva.KonvaEventObject<PointerEvent>) => {
    if (e.evt.button !== 0 || !e.evt.isPrimary) return;
    const st = store.getState();
    if (st.tool === CROP) return;
    if (st.tool !== SELECT) {
      startGesture(e.evt);
      return;
    }
    if (e.target === e.target.getStage()) st.select(null);
    else if (e.target.hasName(ITEM_NAME)) st.select(e.target.id());
  };

  return (
    <div ref={wrapRef} className="relative h-full w-full select-none overflow-hidden" style={{ touchAction: 'none' }}>
      <div
        aria-hidden
        className="absolute shadow-[0_0_0_1px_rgba(255,255,255,0.12),0_8px_32px_rgba(0,0,0,0.5)]"
        style={{
          ...CHECKERBOARD,
          // Panning moves the board by a transform (no layout); only a zoom or a crop changes its size.
          left: 0,
          top: 0,
          width: win.w * view.scale,
          height: win.h * view.scale,
          transform: `translate(${view.origin.x}px, ${view.origin.y}px)`,
          willChange: 'transform',
        }}
      />
      <Stage
        ref={stageRef}
        width={Math.max(1, viewport.w)}
        height={Math.max(1, viewport.h)}
        x={pos.x}
        y={pos.y}
        scaleX={view.scale}
        scaleY={view.scale}
        onPointerDown={onPointerDown}
        className="absolute inset-0"
      >
        {/* The original, alone on a layer of its own once the source is known to be opaque (see useItemShapes). */}
        <Layer ref={baseRef} listening={false} clipX={win.x} clipY={win.y} clipWidth={win.w} clipHeight={win.h} />
        <Layer
          ref={contentRef}
          listening={tool === SELECT}
          clipX={win.x}
          clipY={win.y}
          clipWidth={win.w}
          clipHeight={win.h}
        />
        {!cropMode && suggestions.length > 0 && (
          <Layer listening={false} clipX={win.x} clipY={win.y} clipWidth={win.w} clipHeight={win.h}>
            <SuggestionNodes suggestions={suggestions} scale={view.scale} />
          </Layer>
        )}
        <Layer>
          {cropMode && cropDraft ? (
            <CropNodes
              draft={cropDraft}
              width={assets.info.width}
              height={assets.info.height}
              scale={view.scale}
              onChange={(box) => store.getState().setCropDraft(box)}
            />
          ) : (
            <Handles
              store={store}
              shapes={shapes}
              transformerRef={trRef}
              item={selected ?? null}
              env={assets.env}
              scale={view.scale}
              win={win}
              moving={moving}
            />
          )}
        </Layer>
      </Stage>
      {editingItem && (
        <TextOverlay key={editingItem.id} item={editingItem} env={assets.env} scale={view.scale} stagePos={pos} />
      )}
    </div>
  );
});

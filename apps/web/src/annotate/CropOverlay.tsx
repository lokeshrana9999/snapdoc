/**
 * Crop mode. The stage shows the whole image; everything outside the crop rectangle is
 * dimmed and a Transformer sits on the rectangle. The rectangle is a draft in the store
 * (snapped to whole native pixels by clampCrop) until Apply commits it as one history step.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { Rect, Transformer } from 'react-konva';
import type Konva from 'konva';
import type { Box } from '@snapdoc/contracts';
import { useEditor, useEditorStore } from './useEditor';
import { accent, traceToken } from './Handles';
import { clampAbsBox } from './view';

/** What the crop leaves out: the Trace ink at 55 %, so it reads as shade on the light surround too. */
const dim = (): string => traceToken('--t-ink', '#202f32') + '8c';
const MIN_CROP_PX = 8;

interface LayerProps {
  draft: Box;
  width: number;
  height: number;
  scale: number;
  /** Receives the dragged/resized rectangle in native px. */
  onChange(box: Box): void;
}

/** Konva nodes; goes inside the overlay <Layer>. Takes props only (no context inside <Stage>). */
export function CropNodes({ draft, width, height, scale, onChange }: LayerProps) {
  const rectRef = useRef<Konva.Rect>(null);
  const trRef = useRef<Konva.Transformer>(null);
  /** Box while dragging, so the dimmed area follows before the draft is committed. */
  const [live, setLive] = useState<Box | null>(null);

  useLayoutEffect(() => {
    if (rectRef.current && trRef.current) {
      trRef.current.nodes([rectRef.current]);
      trRef.current.getLayer()?.batchDraw();
    }
  }, []);

  /** The node's current box in native px (scale folded in). */
  const current = (): Box => {
    const r = rectRef.current;
    if (!r) return draft;
    return { x: r.x(), y: r.y(), w: r.width() * r.scaleX(), h: r.height() * r.scaleY() };
  };
  /** Fold drag and scale into a plain box and reset the node to identity scale. */
  const settle = () => {
    const r = rectRef.current;
    if (!r) return;
    const box = current();
    r.setAttrs({ scaleX: 1, scaleY: 1, width: box.w, height: box.h });
    setLive(null);
    onChange(box);
  };

  const b = live ?? draft;
  const x1 = b.x + b.w;
  const y1 = b.y + b.h;
  const ACCENT = accent();
  const DIM = dim();
  return (
    <>
      <Rect x={0} y={0} width={width} height={b.y} fill={DIM} listening={false} />
      <Rect x={0} y={y1} width={width} height={height - y1} fill={DIM} listening={false} />
      <Rect x={0} y={b.y} width={b.x} height={b.h} fill={DIM} listening={false} />
      <Rect x={x1} y={b.y} width={width - x1} height={b.h} fill={DIM} listening={false} />
      <Rect
        ref={rectRef}
        x={draft.x}
        y={draft.y}
        width={draft.w}
        height={draft.h}
        fill="rgba(255,255,255,0.001)"
        stroke="#fff"
        strokeWidth={1.5 / scale}
        dash={[6 / scale, 4 / scale]}
        draggable
        onDragMove={(e) => {
          const n = e.target;
          n.position({
            x: Math.min(Math.max(n.x(), 0), width - n.width() * n.scaleX()),
            y: Math.min(Math.max(n.y(), 0), height - n.height() * n.scaleY()),
          });
          setLive(current());
        }}
        onTransform={() => setLive(current())}
        onDragEnd={settle}
        onTransformEnd={settle}
      />
      <Transformer
        ref={trRef}
        rotateEnabled={false}
        keepRatio={false}
        flipEnabled={false}
        ignoreStroke
        borderStroke={ACCENT}
        borderStrokeWidth={1.5}
        anchorStroke={ACCENT}
        anchorStrokeWidth={1.5}
        anchorFill="#fff"
        anchorSize={10}
        anchorCornerRadius={0}
        boundBoxFunc={(oldBox, newBox) => {
          const st = rectRef.current?.getStage();
          if (!st) return newBox;
          // Clamp to the image: the stage transform maps native px to workspace px.
          const s = st.scaleX();
          const limit = { x: st.x(), y: st.y(), width: width * s, height: height * s };
          return clampAbsBox(oldBox, newBox, limit, MIN_CROP_PX * s);
        }}
      />
    </>
  );
}

/** Floating Apply / Reset / Cancel bar for crop mode (plain HTML over the workspace). */
export function CropBar() {
  const store = useEditorStore();
  const draft = useEditor((s) => s.cropDraft);
  const hasCrop = useEditor((s) => s.history.present.crop !== null);
  if (!draft) return null;
  return (
    <div role="toolbar" aria-label="Crop" className="snap-an-float snap-an-crop t-rise">
      <span className="snap-an-crop-size">
        Crop {draft.w} x {draft.h} px
      </span>
      <button type="button" disabled={!hasCrop} onClick={() => store.getState().resetCrop()} className="t-btn">
        Reset crop
      </button>
      <button type="button" onClick={() => store.getState().cancelCrop()} className="t-btn t-line">
        Cancel
      </button>
      <button type="button" onClick={() => store.getState().applyCrop()} className="t-btn t-primary">
        Apply
      </button>
    </div>
  );
}


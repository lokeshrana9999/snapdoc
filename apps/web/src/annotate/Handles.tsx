/**
 * Selection chrome, drawn in the overlay layer above the items: a Transformer for 'box'
 * tools, two endpoint circles for 'line' tools, a dashed outline for 'point' tools.
 * Rendered inside <Stage>, where React context does not reach, so everything arrives as props.
 */
import { useLayoutEffect, useSyncExternalStore, type RefObject } from 'react';
import { Rect, Transformer } from 'react-konva';
import type Konva from 'konva';
import { getTool, type DrawEnv } from '@snapdoc/annotate';
import { getShapeItem, setShapeItem } from '@snapdoc/annotate/konva';
import type { Box, EditItem, Pt } from '@snapdoc/contracts';
import type { EditorStore } from './store';
import { clampToBox } from './useCreateGesture';
import type { ShapeMap } from './useItemShapes';

/**
 * A Trace colour for canvas drawing. Konva paints to a <canvas>, which cannot read CSS variables,
 * so the token is resolved once from :root (index.css owns the value); the fallback only covers
 * a document without the stylesheet (unit tests).
 */
const resolved = new Map<string, string>();
export function traceToken(name: string, fallback: string): string {
  const hit = resolved.get(name);
  if (hit) return hit;
  const value = typeof document === 'undefined' ? '' : getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (value) resolved.set(name, value);
  return value || fallback;
}

/** Handles and the selection outline: --t-action. Read when drawn, so the stylesheet has loaded. */
export const accent = (): string => traceToken('--t-action', '#086c5e');
const MIN_BOX_PX = 6;
const HANDLE_STROKE = 1.5;
/** Square endpoint handle, in screen px (the circle it replaces was 12 px across). */
const ENDPOINT_PX = 11;

interface Props {
  store: EditorStore;
  shapes: RefObject<ShapeMap>;
  transformerRef: RefObject<Konva.Transformer | null>;
  /** The selected item, or null when handles should be hidden. */
  item: EditItem | null;
  env: DrawEnv;
  scale: number;
  /** The visible image window (native px); endpoint handles are kept inside it. */
  win: Box;
  /** True while a drag is in flight: endpoint circles and outlines would lag behind. */
  moving: boolean;
}

export function Handles({ store, shapes, transformerRef, item: committed, env, scale, win, moving }: Props) {
  // A slider drag previews the item without touching the store: the handles follow the preview.
  const preview = store.getState().preview;
  const previewing = useSyncExternalStore(preview.subscribe, preview.get);
  const item = committed && previewing && previewing.id === committed.id ? previewing.item : committed;
  const tool = item ? getTool(item.type) : undefined;

  // The transformer's box follows the previewed shape (it only notices size changes of the node itself).
  const shown = item !== committed ? item : null;
  useLayoutEffect(() => {
    if (!shown) return;
    const tr = transformerRef.current;
    if (!tr) return;
    tr.forceUpdate();
    tr.getLayer()?.batchDraw();
  }, [shown, transformerRef]);

  const endpoint = (which: 0 | 1, pos: Pt, commit: boolean) => {
    if (!item || !tool?.getPoints || !tool.setPoints) return;
    const apply = (it: EditItem): EditItem => {
      const [a, b] = tool.getPoints!(it);
      return which === 0 ? tool.setPoints!(it, pos, b) : tool.setPoints!(it, a, pos);
    };
    if (commit) {
      store.getState().updateItem(item.id, apply);
    } else {
      const shape = shapes.current.get(item.id);
      if (shape) setShapeItem(shape, apply(getShapeItem(shape)));
    }
  };

  const line = item && tool?.handles === 'line' && !moving ? tool.getPoints?.(item) : undefined;
  const box = item && tool?.handles === 'point' && !moving ? tool.bounds(item, env) : undefined;
  const ACCENT = accent();
  const half = ENDPOINT_PX / 2 / scale;

  return (
    <>
      <Transformer
        ref={transformerRef}
        rotateEnabled={false}
        keepRatio={false}
        flipEnabled={false}
        ignoreStroke
        borderStroke={ACCENT}
        borderStrokeWidth={HANDLE_STROKE}
        anchorStroke={ACCENT}
        anchorStrokeWidth={HANDLE_STROKE}
        anchorFill="#fff"
        anchorSize={9}
        anchorCornerRadius={0}
        boundBoxFunc={(oldBox, newBox) =>
          newBox.width < MIN_BOX_PX || newBox.height < MIN_BOX_PX ? oldBox : newBox
        }
      />
      {box && (
        <Rect
          x={box.x}
          y={box.y}
          width={box.w}
          height={box.h}
          stroke={ACCENT}
          strokeWidth={HANDLE_STROKE / scale}
          dash={[5 / scale, 4 / scale]}
          listening={false}
        />
      )}
      {line &&
        ([0, 1] as const).map((which) => (
          // A white square centred on the endpoint (offset keeps x/y the endpoint itself).
          <Rect
            key={`${item?.id}:${which}`}
            x={line[which].x}
            y={line[which].y}
            width={half * 2}
            height={half * 2}
            offsetX={half}
            offsetY={half}
            fill="#fff"
            stroke={ACCENT}
            strokeWidth={HANDLE_STROKE / scale}
            hitStrokeWidth={9 / scale}
            draggable
            onDragMove={(e) => {
              // Endpoints stay inside the visible window so they can be grabbed again.
              e.target.position(clampToBox(e.target.position(), win));
              endpoint(which, e.target.position(), false);
            }}
            onDragEnd={(e) => endpoint(which, e.target.position(), true)}
            onMouseEnter={(e) => {
              const c = e.target.getStage()?.container();
              if (c) c.style.cursor = 'crosshair';
            }}
            onMouseLeave={(e) => {
              const c = e.target.getStage()?.container();
              if (c) c.style.cursor = '';
            }}
          />
        ))}
    </>
  );
}

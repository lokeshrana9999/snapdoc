/**
 * Zoom and pan maths for the editor workspace. Pure functions.
 *
 * The stage fills the whole workspace, so there is always a margin around the image
 * window where Transformer anchors and endpoint handles at the image edge can be grabbed.
 * `origin` is the workspace position (CSS px) of the window's top-left corner.
 */
import type { Box, Pt } from '@snapdoc/contracts';

export const VIEW_PAD = 48;
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 8;

export interface Size {
  w: number;
  h: number;
}

/** User zoom state: null = fit to the workspace. */
export interface ViewState {
  zoom: number | null;
  origin: Pt | null;
}

export interface ResolvedView {
  scale: number;
  origin: Pt;
  fit: boolean;
}

export function fitScale(viewport: Size, win: Size): number {
  const sx = (viewport.w - VIEW_PAD * 2) / win.w;
  const sy = (viewport.h - VIEW_PAD * 2) / win.h;
  return Math.min(Math.max(Math.min(sx, sy), MIN_ZOOM), 1);
}

/** Keep the window reachable: centre it when it fits, otherwise let it slide within the padding. */
function clampAxis(origin: number, viewLen: number, winLen: number): number {
  if (winLen <= viewLen - VIEW_PAD * 2) return (viewLen - winLen) / 2;
  return Math.min(VIEW_PAD, Math.max(viewLen - VIEW_PAD - winLen, origin));
}

export function resolveView(viewport: Size, win: Box, state: ViewState): ResolvedView {
  if (state.zoom === null) {
    const scale = fitScale(viewport, win);
    return {
      scale,
      origin: { x: (viewport.w - win.w * scale) / 2, y: (viewport.h - win.h * scale) / 2 },
      fit: true,
    };
  }
  const scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, state.zoom));
  const o = state.origin ?? { x: 0, y: 0 };
  return {
    scale,
    origin: {
      x: clampAxis(o.x, viewport.w, win.w * scale),
      y: clampAxis(o.y, viewport.h, win.h * scale),
    },
    fit: false,
  };
}

/** New explicit zoom `scale`, keeping the native point under `anchor` (workspace px) fixed. */
export function zoomAt(current: ResolvedView, scale: number, anchor: Pt, viewport: Size, win: Box): ViewState {
  const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
  const nx = (anchor.x - current.origin.x) / current.scale;
  const ny = (anchor.y - current.origin.y) / current.scale;
  const origin = { x: anchor.x - nx * next, y: anchor.y - ny * next };
  const clamped = resolveView(viewport, win, { zoom: next, origin });
  return { zoom: clamped.scale, origin: clamped.origin };
}

export function panBy(current: ResolvedView, dx: number, dy: number, viewport: Size, win: Box): ViewState {
  const clamped = resolveView(viewport, win, {
    zoom: current.scale,
    origin: { x: current.origin.x + dx, y: current.origin.y + dy },
  });
  return { zoom: clamped.scale, origin: clamped.origin };
}

interface AbsRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Transformer boundBoxFunc helper: clamp the proposed box into `limit` (workspace px) so an
 * anchor dragged past the image edge slides along it; keep the old box if the result would
 * be smaller than `minSize` px.
 */
export function clampAbsBox<T extends AbsRect>(oldBox: T, newBox: T, limit: AbsRect, minSize: number): T {
  const x0 = Math.max(newBox.x, limit.x);
  const y0 = Math.max(newBox.y, limit.y);
  const x1 = Math.min(newBox.x + newBox.width, limit.x + limit.width);
  const y1 = Math.min(newBox.y + newBox.height, limit.y + limit.height);
  if (x1 - x0 < minSize || y1 - y0 < minSize) return oldBox;
  return { ...newBox, x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

function clampRange(v: number, lo: number, hi: number): number {
  return hi < lo ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v));
}

/**
 * Limit a drag offset `p` (native px) so the item with bounds `b` keeps at least `margin` px
 * of itself inside `win`: it can always be grabbed again.
 */
export function clampDragOffset(b: Box, p: Pt, win: Box, margin: number): Pt {
  const mx = Math.min(b.w, margin);
  const my = Math.min(b.h, margin);
  return {
    x: clampRange(p.x, win.x - b.x - b.w + mx, win.x + win.w - b.x - mx),
    y: clampRange(p.y, win.y - b.y - b.h + my, win.y + win.h - b.y - my),
  };
}

/** Stage position so that native point (win.x, win.y) lands on `origin`. */
export function stagePosition(view: ResolvedView, win: Box): Pt {
  return { x: view.origin.x - win.x * view.scale, y: view.origin.y - win.y * view.scale };
}

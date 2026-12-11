import { describe, expect, it } from 'vitest';
import { clampAbsBox, clampDragOffset, fitScale, resolveView, stagePosition, zoomAt, VIEW_PAD } from './view';

const viewport = { w: 1000, h: 700 };
const win = { x: 0, y: 0, w: 2000, h: 1000 };

describe('view', () => {
  it('fit never upscales and leaves a margin for handles at the edges', () => {
    expect(fitScale(viewport, { w: 100, h: 50 })).toBe(1);
    const s = fitScale(viewport, win);
    expect(s).toBeCloseTo((1000 - VIEW_PAD * 2) / 2000);
    const v = resolveView(viewport, win, { zoom: null, origin: null });
    expect(v.origin.x).toBeGreaterThanOrEqual(VIEW_PAD);
    expect(v.fit).toBe(true);
  });

  it('zoomAt keeps the point under the pointer fixed', () => {
    const fit = resolveView(viewport, win, { zoom: null, origin: null });
    const anchor = { x: 300, y: 300 };
    const native = { x: (anchor.x - fit.origin.x) / fit.scale, y: (anchor.y - fit.origin.y) / fit.scale };
    const state = zoomAt(fit, 1, anchor, viewport, win);
    const next = resolveView(viewport, win, state);
    expect(next.scale).toBe(1);
    expect(next.origin.x + native.x * next.scale).toBeCloseTo(anchor.x, 0);
    expect(next.origin.y + native.y * next.scale).toBeCloseTo(anchor.y, 0);
  });

  it('pan is clamped so the image stays reachable', () => {
    const v = resolveView(viewport, win, { zoom: 1, origin: { x: 5000, y: -5000 } });
    expect(v.origin.x).toBe(VIEW_PAD);
    expect(v.origin.y).toBe(viewport.h - VIEW_PAD - 1000);
  });

  it('drag offset keeps a grabbable part of the item inside the window', () => {
    const win = { x: 0, y: 0, w: 1000, h: 500 };
    const b = { x: 100, y: 100, w: 200, h: 50 };
    expect(clampDragOffset(b, { x: 0, y: 0 }, win, 20)).toEqual({ x: 0, y: 0 });
    // dragged far right: 20 px of the box must remain left of win.x + win.w
    expect(clampDragOffset(b, { x: 5000, y: 0 }, win, 20).x).toBe(1000 - 100 - 20);
    // dragged far left: the right 20 px stay inside
    expect(clampDragOffset(b, { x: -5000, y: 0 }, win, 20).x).toBe(0 - 100 - 200 + 20);
    // an item smaller than the margin keeps its whole size inside
    expect(clampDragOffset({ x: 0, y: 0, w: 5, h: 5 }, { x: 9999, y: 9999 }, win, 20)).toEqual({ x: 995, y: 495 });
  });

  it('crop box is clamped into the image, not rejected, and keeps a minimum size', () => {
    const limit = { x: 100, y: 100, width: 400, height: 300 };
    const old = { x: 150, y: 150, width: 200, height: 100 };
    // dragged past the left/top edges: slides along them
    expect(clampAbsBox(old, { x: 60, y: 90, width: 290, height: 160 }, limit, 4)).toEqual({ x: 100, y: 100, width: 250, height: 150 });
    // past the right/bottom edges
    expect(clampAbsBox(old, { x: 150, y: 150, width: 900, height: 900 }, limit, 4)).toEqual({ x: 150, y: 150, width: 350, height: 250 });
    // collapsed below the minimum: previous box
    expect(clampAbsBox(old, { x: 150, y: 150, width: 2, height: 100 }, limit, 4)).toBe(old);
  });

  it('stage position offsets by the crop window', () => {
    const crop = { x: 200, y: 100, w: 400, h: 300 };
    const v = resolveView(viewport, crop, { zoom: null, origin: null });
    const p = stagePosition(v, crop);
    expect(p.x + crop.x * v.scale).toBeCloseTo(v.origin.x);
  });
});

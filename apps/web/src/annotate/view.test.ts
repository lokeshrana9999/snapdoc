import { describe, expect, it } from 'vitest';
import { fitScale, resolveView, stagePosition, zoomAt, VIEW_PAD } from './view';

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

  it('stage position offsets by the crop window', () => {
    const crop = { x: 200, y: 100, w: 400, h: 300 };
    const v = resolveView(viewport, crop, { zoom: null, origin: null });
    const p = stagePosition(v, crop);
    expect(p.x + crop.x * v.scale).toBeCloseTo(v.origin.x);
  });
});

import { describe, expect, it } from 'vitest';
import { dimRects, sameBox } from './cropGeometry';
import { isOpaqueSource } from './opaqueSource';

function pixels(width: number, height: number, alpha: (i: number) => number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = 10;
    data[i * 4 + 1] = 20;
    data[i * 4 + 2] = 30;
    data[i * 4 + 3] = alpha(i);
  }
  return { width, height, data };
}

describe('opaque source', () => {
  it('is true only when every pixel is fully opaque', () => {
    expect(isOpaqueSource(pixels(40, 30, () => 255))).toBe(true);
  });

  it('one translucent or transparent pixel anywhere makes it false (the blur keeps its own layer then)', () => {
    expect(isOpaqueSource(pixels(40, 30, (i) => (i === 0 ? 0 : 255)))).toBe(false);
    expect(isOpaqueSource(pixels(40, 30, (i) => (i === 40 * 30 - 1 ? 254 : 255)))).toBe(false);
  });

  it('fails closed on pixels that are shorter than the stated size', () => {
    const short = { width: 40, height: 30, data: new Uint8ClampedArray(10) };
    expect(isOpaqueSource(short)).toBe(false);
  });
});

describe('crop geometry', () => {
  it('the four dimming rectangles cover the image outside the crop box and nothing inside it', () => {
    const box = { x: 20, y: 10, w: 60, h: 40 };
    const [top, bottom, left, right] = dimRects(box, 200, 100);
    expect(top).toEqual({ x: 0, y: 0, width: 200, height: 10 });
    expect(bottom).toEqual({ x: 0, y: 50, width: 200, height: 50 });
    expect(left).toEqual({ x: 0, y: 10, width: 20, height: 40 });
    expect(right).toEqual({ x: 80, y: 10, width: 120, height: 40 });
    const area = [top, bottom, left, right].reduce((sum, r) => sum + r.width * r.height, 0);
    expect(area).toBe(200 * 100 - box.w * box.h);
  });

  it('a full-image crop dims nothing', () => {
    for (const r of dimRects({ x: 0, y: 0, w: 200, h: 100 }, 200, 100)) expect(r.width * r.height).toBe(0);
  });

  it('sameBox compares all four fields', () => {
    expect(sameBox({ x: 1, y: 2, w: 3, h: 4 }, { x: 1, y: 2, w: 3, h: 4 })).toBe(true);
    expect(sameBox({ x: 1, y: 2, w: 3, h: 4 }, { x: 1, y: 2, w: 3, h: 5 })).toBe(false);
  });
});

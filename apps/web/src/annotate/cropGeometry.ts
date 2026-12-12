/** Geometry of the crop overlay, kept pure so the dimmed area can be moved without React. */
import type { Box } from '@snapdoc/contracts';

export interface DimRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The four rectangles that dim everything outside `box` in an image of `width` x `height`: top, bottom, left, right. */
export function dimRects(box: Box, width: number, height: number): [DimRect, DimRect, DimRect, DimRect] {
  const x1 = box.x + box.w;
  const y1 = box.y + box.h;
  return [
    { x: 0, y: 0, width, height: box.y },
    { x: 0, y: y1, width, height: height - y1 },
    { x: 0, y: box.y, width: box.x, height: box.h },
    { x: x1, y: box.y, width: width - x1, height: box.h },
  ];
}

export function sameBox(a: Box, b: Box): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

// Adding a tool = one file in this folder + one line here.
import type { ToolDef } from '../define';
import { arrow } from './arrow';
import { blur } from './blur';
import { ellipse } from './ellipse';
import { rect } from './rect';
import { text } from './text';

export { arrow, blur, ellipse, rect, text };
export type { ArrowItem } from './arrow';
export type { BlurItem } from './blur';
export type { EllipseItem } from './ellipse';
export type { RectItem } from './rect';
export type { TextItem } from './text';
export { effectiveBlock, minMosaicBlock, snapBoxOut, SOLID_FILL } from './blur';
export { effectiveSize, LINE_HEIGHT, PLATE_PAD } from './text';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const allTools: ToolDef<any>[] = [rect, ellipse, arrow, text, blur];

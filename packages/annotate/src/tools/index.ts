// Adding a tool = one file in this folder + one line here. The registry picks up every ToolDef
// exported from this file (toolbar order: ToolDef.order, then type). Only tools are exported here.
export { rect, type RectItem } from './rect';
export { ellipse, type EllipseItem } from './ellipse';
export { arrow, type ArrowItem } from './arrow';
export { text, type TextItem } from './text';
export { blur, type BlurItem } from './blur';
export { step, type StepItem } from './step';
export { spotlight, type SpotlightItem } from './spotlight';
export { mask, type MaskItem } from './mask';

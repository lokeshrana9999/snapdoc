// Public surface of @snapdoc/annotate. The Konva adapter lives in '@snapdoc/annotate/konva'.
export * from './define';
export * from './reproject';
export type { Box, Pt, EditItem, EditLayer } from '@snapdoc/contracts';
export { drawableItem, isDrawable } from './drawable';
export { tools, getTool, getToolByHotkey, isKnown, isToolDef, orderTools, RESERVED_HOTKEYS } from './registry';
export { PRESET_LIST, getPreset, presetStyle, presetDefaults, applyPreset } from './presets/index';
export type { AnyTool } from './registry';
export {
  compose,
  drawItems,
  drawBase,
  createEnv,
  readSourcePixels,
  outputWindow,
  DEFAULT_FONT_FAMILY,
} from './compose';
export type { CanvasLike, CreateCanvas, ComposeOptions } from './compose';
export {
  emptyLayer,
  clampCrop,
  isFullCrop,
  isEmptyLayer,
  defaultsForImage,
  DEFAULT_COLOR,
} from './layer';
export type { LayerSource } from './layer';
export { rect, ellipse, arrow, text, blur, step, spotlight } from './tools/index';
export type { RectItem, EllipseItem, ArrowItem, TextItem, BlurItem, StepItem, SpotlightItem } from './tools/index';
export { effectiveBlock, minMosaicBlock, snapBoxOut, SOLID_FILL } from './tools/blur';
export { effectiveSize, LINE_HEIGHT, PLATE_PAD } from './tools/text';
export { textFont, textLines } from './tools/text';
export { nextStep, STEP_SCALE } from './tools/step';
export { DEFAULT_DIM } from './tools/spotlight';
export { normaliseBox, contrastColor } from './tools/common';

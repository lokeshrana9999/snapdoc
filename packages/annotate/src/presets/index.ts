/**
 * Style presets. Adding one = one file in this folder + one line in PRESET_LIST.
 * A preset sets the colour and scales the image's default stroke and font size; each tool's
 * `restyle` takes the parts that apply to it, so presets know nothing about tools.
 */
import type { EditItem } from '@snapdoc/contracts';
import type { StyleInput, StylePreset, ToolDefaults } from '../define';
import { getTool } from '../registry';
import { classic } from './classic';
import { highlight } from './highlight';
import { subtle } from './subtle';

export const PRESET_LIST: readonly StylePreset[] = [classic, highlight, subtle];

export function getPreset(id: string): StylePreset | undefined {
  return PRESET_LIST.find((p) => p.id === id);
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** The concrete style of a preset on an image whose unscaled defaults are `base`. */
export function presetStyle(preset: StylePreset, base: ToolDefaults): StyleInput {
  return {
    color: preset.color,
    strokeWidth: round2(Math.max(1, base.strokeWidth * preset.strokeScale)),
    fontSize: round2(Math.max(8, base.fontSize * preset.fontScale)),
    plate: preset.plate,
  };
}

/** Creation defaults under a preset (what create() receives). */
export function presetDefaults(preset: StylePreset, base: ToolDefaults): ToolDefaults {
  const s = presetStyle(preset, base);
  return { color: s.color, strokeWidth: s.strokeWidth, fontSize: s.fontSize };
}

/** An item restyled by its tool; unchanged (same object) for unknown types and tools without restyle. */
export function applyPreset(item: EditItem, preset: StylePreset, base: ToolDefaults): EditItem {
  const tool = getTool(item.type);
  if (!tool?.restyle || !tool.schema.safeParse(item).success) return item;
  return tool.restyle(item, presetStyle(preset, base));
}

import type { ToolDef } from './define';
import { allTools } from './tools/index';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyTool = ToolDef<any>;

/** Every registered tool, in toolbar order. */
export const tools: readonly AnyTool[] = allTools;

const byType = new Map<string, AnyTool>();
for (const t of tools) {
  if (byType.has(t.type)) throw new Error(`duplicate tool type: ${t.type}`);
  byType.set(t.type, t);
}

export function getTool(type: string): AnyTool | undefined {
  return byType.get(type);
}

/** False for item types written by a newer build: such items are kept but never drawn. */
export function isKnown(type: string): boolean {
  return byType.has(type);
}

export function getToolByHotkey(key: string): AnyTool | undefined {
  const k = key.toUpperCase();
  return tools.find((t) => t.hotkey === k);
}

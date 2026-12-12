import type { ToolDef } from './define';
import * as registered from './tools/index';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyTool = ToolDef<any>;

/** A value exported from tools/index.ts that is a tool definition. */
export function isToolDef(value: unknown): value is AnyTool {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Partial<AnyTool>;
  return typeof v.type === 'string' && typeof v.draw === 'function' && typeof v.create === 'function' && v.schema !== undefined;
}

const DEFAULT_ORDER = 1000;

/** Editor modes that are not tools: V select, C crop. */
export const RESERVED_HOTKEYS: ReadonlySet<string> = new Set(['V', 'C']);

/** Toolbar order: ToolDef.order (default last), then type. Exported for tests of other tool sets. */
export function orderTools(defs: Iterable<unknown>): AnyTool[] {
  return [...defs]
    .filter(isToolDef)
    .sort((a, b) => (a.order ?? DEFAULT_ORDER) - (b.order ?? DEFAULT_ORDER) || a.type.localeCompare(b.type));
}

/** Every registered tool, in toolbar order. */
export const tools: readonly AnyTool[] = orderTools(Object.values(registered));

const byType = new Map<string, AnyTool>();
const byHotkey = new Map<string, AnyTool>();
for (const t of tools) {
  if (byType.has(t.type)) throw new Error(`duplicate tool type: ${t.type}`);
  byType.set(t.type, t);
  if (t.hotkey) {
    if (!/^[A-Z]$/.test(t.hotkey)) throw new Error(`tool ${t.type}: hotkey must be one uppercase letter`);
    if (RESERVED_HOTKEYS.has(t.hotkey)) throw new Error(`tool ${t.type}: hotkey ${t.hotkey} is reserved by the editor`);
    if (byHotkey.has(t.hotkey)) throw new Error(`duplicate hotkey ${t.hotkey}: ${byHotkey.get(t.hotkey)!.type} and ${t.type}`);
    byHotkey.set(t.hotkey, t);
  }
}

export function getTool(type: string): AnyTool | undefined {
  return byType.get(type);
}

/** False for item types written by a newer build: such items are kept but never drawn. */
export function isKnown(type: string): boolean {
  return byType.has(type);
}

export function getToolByHotkey(key: string): AnyTool | undefined {
  return byHotkey.get(key.toUpperCase());
}

/**
 * The tool registry contract. Written by hand before any tool exists; tools and the
 * compositor are built against it.
 *
 * Rule: a tool's `draw()` is the ONLY place its pixels are decided. Konva calls it through
 * `sceneFunc` (interaction only: hit-testing, handles), `compose()` calls it directly
 * (doc view, PDF raster, tests). There is no second renderer to drift.
 *
 * Coordinate space: every number in an item is in the original image's native pixels.
 * Callers set the context transform (zoom, crop offset) before calling draw(); a tool
 * never knows the output scale.
 */
import type { z } from 'zod';
import type { Box, EditItem, Pt } from '@snapdoc/contracts';

/**
 * The 2D context surface tools may use. A structural subset that the browser's
 * CanvasRenderingContext2D, Konva's native context (`context._context`) and
 * @napi-rs/canvas's SKRSContext2D all satisfy, so tools run unchanged in Node.
 * Style properties are `unknown` so each engine's richer types still assign.
 * If a tool needs something not listed, add it here (one place, reviewed).
 */
export interface Ctx2D {
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  rotate(angle: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  roundRect?(x: number, y: number, w: number, h: number, radii?: number | number[]): void;
  arc(x: number, y: number, r: number, start: number, end: number, ccw?: boolean): void;
  ellipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    rotation: number,
    start: number,
    end: number,
    ccw?: boolean,
  ): void;
  fill(): void;
  stroke(): void;
  clip(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
  setLineDash(segments: number[]): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  drawImage(image: any, ...args: number[]): void;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineCap: unknown;
  lineJoin: unknown;
  globalAlpha: number;
  font: string;
  textBaseline: unknown;
  textAlign: unknown;
  imageSmoothingEnabled: boolean;
}

/** RGBA bytes of the ORIGINAL image at native resolution (row-major, 4 bytes per px). */
export interface SourcePixels {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

/** Everything a tool may read besides its item. Identical in Konva and in compose(). */
export interface DrawEnv {
  /** Original pixels, for tools that sample the image (blur). Never the annotated result. */
  source: SourcePixels;
  /** CSS font-family list used by text-like tools. */
  fontFamily: string;
  /** Width in native px of `text` set in `font`; needed by bounds() of text-like tools. */
  measureText(text: string, font: string): number;
}

/** Defaults the UI passes to create(), already scaled to the image (eg stroke = width / 400). */
export interface ToolDefaults {
  color: string;
  strokeWidth: number;
  fontSize: number;
}

/** How the editor lets the user manipulate an item after creation. */
export type Handles =
  | 'box' // move + resize via a bounding box (Konva Transformer) -> resize()
  | 'line' // move + drag either endpoint -> getPoints()/setPoints()
  | 'point'; // move only (text); content edited via the inspector or inline

export interface CreateInput {
  id: string;
  /** Drag gesture start and end, native px. For a click, from equals to. */
  from: Pt;
  to: Pt;
  defaults: ToolDefaults;
  /** The layer's current items, for tools that depend on them (step numbers count up). */
  items?: readonly EditItem[];
}

/** A style picked from a preset, already scaled to the image. Tools take what applies to them. */
export interface StyleInput {
  color: string;
  strokeWidth: number;
  fontSize: number;
  /** Text-like tools: draw a contrasting plate behind the text. */
  plate: boolean;
}

/**
 * A mapping from one image's native pixel space to another's (phase 7.5d Refresh): `pt` maps a
 * point, `scale` is the factor for lengths (stroke widths, font and disc sizes, blur cells).
 * Anisotropic stretches use the geometric mean for `scale`.
 */
export interface Projection {
  pt(p: Pt): Pt;
  scale: number;
}

export interface ToolDef<T extends EditItem = EditItem> {
  /** The item `type` this tool owns. Unique across the registry. */
  type: string;
  /** Toolbar label. */
  label: string;
  /** Single uppercase letter; the UI binds it when no input has focus. */
  hotkey?: string;
  /** Toolbar position, lower first (default: after every tool that sets one). */
  order?: number;
  /** Toolbar icon: SVG path data in a 24x24 box, stroked. Without one the toolbar shows the label's first letter. */
  icon?: string;
  handles: Handles;
  /** Full item schema (envelope + tool fields). Used to validate items before drawing. */
  schema: z.ZodType<T>;
  /** Build an item from a gesture. Return null when the gesture is too small to mean anything. */
  create(input: CreateInput): T | null;
  /** The only renderer. Draw in native px; must not depend on anything outside (item, env). */
  draw(ctx: Ctx2D, item: T, env: DrawEnv): void;
  /** Axis-aligned bounds in native px, for hit-testing, selection and handles. */
  bounds(item: T, env: DrawEnv): Box;
  /** Return a moved copy. Never mutate `item`. */
  translate(item: T, dx: number, dy: number): T;
  /**
   * Return a copy mapped into another image's pixel space (screenshot swap). Optional: without it
   * the item is translated so its bounds' centre lands on the projected centre, size unchanged.
   */
  project?(item: T, projection: Projection): T;
  /** handles === 'box': return a copy fitted to `box`. */
  resize?(item: T, box: Box): T;
  /** handles === 'line': the two endpoints, and a copy with new endpoints. */
  getPoints?(item: T): [Pt, Pt];
  setPoints?(item: T, from: Pt, to: Pt): T;
  /** Return a copy in this style (style presets). Tools without style (spotlight) leave it out. */
  restyle?(item: T, style: StyleInput): T;
  /**
   * For tools whose job is to hide pixels: the item to draw when `raw` FAILS the schema, or null
   * to draw nothing. A redaction must fail closed, so blur turns any item with a usable box into a
   * solid box. Called only for items of this tool's type.
   */
  failClosed?(raw: EditItem): T | null;
}

/** A named style for new and selected items (the inspector's preset buttons). */
export interface StylePreset {
  id: string;
  label: string;
  color: string;
  /** Multiplies the image's default stroke width. */
  strokeScale: number;
  /** Multiplies the image's default font size. */
  fontScale: number;
  plate: boolean;
}

/** Identity function for a preset file; adding a preset = one file in src/presets/ + one line in its index. */
export function definePreset(preset: StylePreset): StylePreset {
  return preset;
}

/**
 * Identity function that gives a tool file full type inference.
 *
 *   export const rect = defineTool<RectItem>({ type: 'rect', ... });
 *
 * Adding a tool = one file in src/tools/ + one line in src/tools/index.ts.
 */
export function defineTool<T extends EditItem>(def: ToolDef<T>): ToolDef<T> {
  return def;
}

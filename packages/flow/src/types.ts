/**
 * Shared contracts between the pure stages: `place` (layout + routing) and `scene` (SVG tree).
 * Written by the lead before the stages; extend, do not rename.
 *
 *   source --parse--> FlowGraph --place--> Layout --scene--> SceneElement --(adapter)--> React / HAST
 */
import type { NodeKind } from './model';

/** Node box, centred on the node's (x, y). */
export const NODE_W = 152;
export const NODE_H = 68;
/** Node label: Inter 600, 14 px, at most two lines inside NODE_W - 2 * NODE_PAD_X. */
export const NODE_LABEL_SIZE = 14;
export const NODE_LABEL_WEIGHT = 600;
export const NODE_PAD_X = 12;
export const NODE_LABEL_WIDTH = NODE_W - 2 * NODE_PAD_X;
/** Kind caption above the label (START / STEP / CHECK / END): Inter 700, 9 px. */
export const CAPTION_SIZE = 9;
export const CAPTION_WEIGHT = 700;
/** Edge label pill: Inter 400, 12 px, one line, padded horizontally. */
export const EDGE_LABEL_SIZE = 12;
export const EDGE_LABEL_WEIGHT = 400;
export const EDGE_LABEL_PAD_X = 6;
export const EDGE_LABEL_H = 18;
/** Arrowhead: filled triangle path, tip on the route's last point. */
export const ARROW_LENGTH = 8;
export const ARROW_HALF_WIDTH = 4.5;

export interface Point {
  x: number;
  y: number;
}

/** One straight piece of a route, in drawing order. Horizontal or vertical only. */
export interface Run {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface PlacedNode {
  id: string;
  kind: NodeKind;
  label: string;
  /** Centre, as saved. */
  x: number;
  y: number;
  col: number;
  row: number;
  /** Label wrapped to one or two lines (see text.ts `wrap`). */
  lines: string[];
  /** False when the label overflowed two lines and was cut with an ellipsis. */
  fits: boolean;
}

export interface PlacedEdge {
  /** Directed pair key `from>to` (model.ts `edgeKey`). */
  key: string;
  from: string;
  to: string;
  label?: string;
  /** Position in graph.edges: the deterministic tie-breaker. */
  index: number;
  /** `direct`: orthogonal neighbours, one straight run. `routed`: through gutters. */
  route: 'direct' | 'routed';
  /**
   * Polyline vertices. Starts on the source box boundary, ends on the target box boundary
   * (the arrow tip). Consecutive points differ in x or y only. Integers or .5 values.
   */
  points: Point[];
  /** Same geometry as `points`, as ordered straight runs (for optional reveal animation). */
  runs: Run[];
  /** Centre of the label pill, present only when the edge has a label. */
  labelAt?: Point;
  /** Width of the label pill in px (text width + 2 * EDGE_LABEL_PAD_X). */
  labelWidth?: number;
}

export interface Layout {
  /**
   * Visible part of the 800 x 480 sheet after trimming empty outer rows (top and bottom only;
   * columns are never trimmed). Always x = 0, width = 800; y and height are multiples of 160.
   */
  viewBox: { x: number; y: number; width: number; height: number };
  /** In graph.nodes order. */
  nodes: PlacedNode[];
  /** In graph.edges order. */
  edges: PlacedEdge[];
}

/** SVG elements a scene may contain. Renderers refuse anything else. */
export const SCENE_TAGS = ['svg', 'g', 'path', 'rect', 'text', 'title', 'desc'] as const;
export type SceneTag = (typeof SCENE_TAGS)[number];

/**
 * Attributes a scene may set (SVG attribute spelling). Renderers refuse anything else: no
 * event handlers, no href, no style, no class.
 */
export const SCENE_ATTRS = [
  'viewBox', 'width', 'xmlns', 'role', 'aria-label', 'aria-hidden', 'transform',
  'd', 'x', 'y', 'rx', 'fill', 'stroke', 'stroke-width', 'stroke-linejoin', 'stroke-linecap',
  'font-family', 'font-size', 'font-weight', 'letter-spacing', 'text-anchor', 'dominant-baseline', 'height',
  'data-node', 'data-kind', 'data-edge', 'data-reveal', 'data-part',
] as const;
export type SceneAttr = (typeof SCENE_ATTRS)[number];

export interface SceneText {
  tag: '#text';
  value: string;
}

export interface SceneElement {
  tag: SceneTag;
  attrs: Partial<Record<SceneAttr, string | number>>;
  children: (SceneElement | SceneText)[];
}

export interface SceneOptions {
  /** `screen` for the editor, `paper` for print (design-system paper palette). Default screen. */
  palette?: 'screen' | 'paper';
  /**
   * Adds `data-reveal` order indexes to edge groups for optional reveal animation. Must not
   * change any geometry: the full path is in the tree on frame zero either way.
   */
  motion?: boolean;
  /** Accessible title; default "Process map". */
  title?: string;
}

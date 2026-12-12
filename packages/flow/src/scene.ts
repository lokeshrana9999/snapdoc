import { place } from './layout';
import type { FlowGraph, NodeKind } from './model';
import {
  ARROW_HALF_WIDTH,
  ARROW_LENGTH,
  CAPTION_SIZE,
  CAPTION_WEIGHT,
  EDGE_LABEL_H,
  EDGE_LABEL_SIZE,
  EDGE_LABEL_WEIGHT,
  NODE_H,
  NODE_LABEL_SIZE,
  NODE_LABEL_WEIGHT,
  NODE_W,
} from './types';
import type { Layout, PlacedEdge, PlacedNode, Point, SceneAttr, SceneElement, SceneOptions, SceneText } from './types';

interface Palette {
  ink: string;
  edge: string;
  /** Edge label pill: sits on the line, so it matches the page. */
  page: string;
  step: { fill: string; stroke: string; caption: string };
  decision: { fill: string; stroke: string; caption: string };
  terminal: { fill: string; stroke: string; caption: string };
}

/** Paper is the design-system print palette; screen differs only in the step caption accent. */
const PAPER: Palette = {
  ink: '#202F32',
  edge: '#637373',
  page: '#FFFFFF',
  step: { fill: '#FFFFFF', stroke: '#637373', caption: '#637373' },
  decision: { fill: '#FFF9EF', stroke: '#946120', caption: '#946120' },
  terminal: { fill: '#E6F4EF', stroke: '#086C5E', caption: '#086C5E' },
};
const SCREEN: Palette = { ...PAPER, step: { ...PAPER.step, caption: '#6551BF' } };

const CAPTIONS: Record<NodeKind, string> = { start: 'START', step: 'STEP', decision: 'CHECK', end: 'END' };
const NODE_STROKE = 1.5;
const EDGE_STROKE = 1.6;

type Attrs = SceneElement['attrs'];

const el = (tag: SceneElement['tag'], attrs: Attrs, children: SceneElement['children'] = []): SceneElement => ({
  tag,
  attrs,
  children,
});
const text = (value: string): SceneText => ({ tag: '#text', value });
/** Round away float noise and negative zero so output bytes are stable. */
const num = (value: number): number => Math.round(value * 1000) / 1000 + 0;
const pair = (p: Point): string => `${num(p.x)} ${num(p.y)}`;

/** `M x y` then H / V for axis-aligned steps, L otherwise. Derived only from the points. */
function pathOf(points: Point[]): string {
  const first = points[0];
  if (!first) return '';
  let d = `M${pair(first)}`;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    d += b.y === a.y ? `H${num(b.x)}` : b.x === a.x ? `V${num(b.y)}` : `L${pair(b)}`;
  }
  return d;
}

/** Filled triangle whose tip is the route's last point, pointing along the last run. */
function arrowOf(points: Point[]): string {
  const tip = points.at(-1)!;
  // Walk back to the last point that differs from the tip, so a zero-length final run still points sensibly.
  const from = [...points].reverse().find((p) => p.x !== tip.x || p.y !== tip.y) ?? { x: tip.x, y: tip.y - 1 };
  const length = Math.hypot(tip.x - from.x, tip.y - from.y);
  const ux = (tip.x - from.x) / length;
  const uy = (tip.y - from.y) / length;
  const base = { x: tip.x - ux * ARROW_LENGTH, y: tip.y - uy * ARROW_LENGTH };
  const a = { x: base.x - uy * ARROW_HALF_WIDTH, y: base.y + ux * ARROW_HALF_WIDTH };
  const b = { x: base.x + uy * ARROW_HALF_WIDTH, y: base.y - ux * ARROW_HALF_WIDTH };
  return `M${pair(tip)}L${pair(a)}L${pair(b)}Z`;
}

function edgeGroup(edge: PlacedEdge, palette: Palette, motion: boolean): SceneElement {
  const attrs: Attrs = { 'data-edge': edge.key };
  if (motion) attrs['data-reveal'] = edge.index;
  const children: SceneElement['children'] = [];
  if (edge.points.length > 0) {
    children.push(
      el('path', {
        d: pathOf(edge.points),
        fill: 'none',
        stroke: palette.edge,
        'stroke-width': EDGE_STROKE,
        'stroke-linejoin': 'round',
      }),
      el('path', { d: arrowOf(edge.points), fill: palette.edge }),
    );
  }
  if (edge.label !== undefined && edge.labelAt && edge.labelWidth !== undefined) {
    const { x, y } = edge.labelAt;
    children.push(
      el('rect', {
        x: num(x - edge.labelWidth / 2),
        y: num(y - EDGE_LABEL_H / 2),
        width: num(edge.labelWidth),
        height: EDGE_LABEL_H,
        rx: 9,
        fill: palette.page,
      }),
      el(
        'text',
        {
          x: num(x),
          y: num(y),
          'dominant-baseline': 'central',
          'font-size': EDGE_LABEL_SIZE,
          'font-weight': EDGE_LABEL_WEIGHT,
          fill: palette.edge,
        },
        [text(edge.label)],
      ),
    );
  }
  return el('g', attrs, children);
}

function shapeOf(node: PlacedNode, palette: Palette): SceneElement {
  const colours = node.kind === 'decision' ? palette.decision : node.kind === 'step' ? palette.step : palette.terminal;
  const paint = { fill: colours.fill, stroke: colours.stroke, 'stroke-width': NODE_STROKE, 'stroke-linejoin': 'round' } as const;
  if (node.kind === 'decision') {
    const hw = NODE_W / 2;
    const hh = NODE_H / 2;
    const inset = hw - 60;
    return el('path', { d: `M${-hw} 0L${-hw + inset} ${-hh}H${hw - inset}L${hw} 0L${hw - inset} ${hh}H${-hw + inset}Z`, ...paint });
  }
  return el('rect', {
    x: -NODE_W / 2,
    y: -NODE_H / 2,
    width: NODE_W,
    height: NODE_H,
    rx: node.kind === 'step' ? 12 : 34,
    ...paint,
  });
}

function nodeGroup(node: PlacedNode, palette: Palette): SceneElement {
  const colours = node.kind === 'decision' ? palette.decision : node.kind === 'step' ? palette.step : palette.terminal;
  const two = node.lines.length > 1;
  const lineY = two ? [3, 20] : [8];
  const children: SceneElement['children'] = [
    shapeOf(node, palette),
    el(
      'text',
      {
        y: two ? -19 : -14,
        'font-size': CAPTION_SIZE,
        'font-weight': CAPTION_WEIGHT,
        'letter-spacing': 1.2,
        fill: colours.caption,
      },
      [text(CAPTIONS[node.kind])],
    ),
  ];
  node.lines.slice(0, 2).forEach((line, i) => {
    children.push(
      el('text', { y: lineY[i]!, 'font-size': NODE_LABEL_SIZE, 'font-weight': NODE_LABEL_WEIGHT, fill: palette.ink }, [text(line)]),
    );
  });
  return el('g', { 'data-node': node.id, 'data-kind': node.kind, transform: `translate(${num(node.x)} ${num(node.y)})` }, children);
}

/** Plain-sentence reading of the diagram for assistive tech: every link in order, then isolated nodes. */
function describe(layout: Layout): string {
  const labelOf = new Map(layout.nodes.map((n) => [n.id, n.label]));
  const name = (id: string) => labelOf.get(id) ?? id;
  const linked = new Set<string>();
  const sentences = layout.edges.map((e) => {
    linked.add(e.from).add(e.to);
    return `${name(e.from)} leads to ${name(e.to)}${e.label !== undefined ? ` (${e.label})` : ''}.`;
  });
  for (const node of layout.nodes) if (!linked.has(node.id)) sentences.push(`${node.label} has no links.`);
  return sentences.join(' ');
}

/** Build the SVG tree from an already placed layout. Pure; colours are the only palette effect. */
export function sceneFromLayout(layout: Layout, options: SceneOptions = {}): SceneElement {
  const palette = options.palette === 'paper' ? PAPER : SCREEN;
  const motion = options.motion === true;
  const title = options.title ?? 'Process map';
  const { x, y, width, height } = layout.viewBox;
  const rootAttrs: Partial<Record<SceneAttr, string | number>> = {
    xmlns: 'http://www.w3.org/2000/svg',
    viewBox: `${num(x)} ${num(y)} ${num(width)} ${num(height)}`,
    width: '100%',
    role: 'img',
    'aria-label': title,
    'font-family': 'Inter, sans-serif',
    'text-anchor': 'middle',
  };
  return el('svg', rootAttrs, [
    el('title', {}, [text(title)]),
    el('desc', {}, [text(describe(layout))]),
    el('g', { 'data-part': 'edges' }, layout.edges.map((edge) => edgeGroup(edge, palette, motion))),
    el('g', { 'data-part': 'nodes' }, layout.nodes.map((node) => nodeGroup(node, palette))),
  ]);
}

export function scene(graph: FlowGraph, options: SceneOptions = {}): SceneElement {
  return sceneFromLayout(place(graph), options);
}

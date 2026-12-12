import { describe, expect, it, vi } from 'vitest';
import { sceneFromLayout } from '../src/scene';
import { ARROW_HALF_WIDTH, ARROW_LENGTH, EDGE_LABEL_H, NODE_H, NODE_W, SCENE_ATTRS, SCENE_TAGS } from '../src/types';
import type { Layout, PlacedEdge, PlacedNode, Point, SceneElement, SceneText } from '../src/types';

// These tests feed hand-built layouts to `sceneFromLayout`; `place` is never called, so keep the
// layout stage (and its imports) out of this suite.
vi.mock('../src/layout', () => ({
  place: () => {
    throw new Error('place is not used by scene tests');
  },
}));

type Child = SceneElement | SceneText;

const isText = (c: Child): c is SceneText => c.tag === '#text';

function node(id: string, kind: PlacedNode['kind'], label: string, col: number, row: number, lines = [label]): PlacedNode {
  return { id, kind, label, x: 100 + 200 * col, y: 80 + 160 * row, col, row, lines, fits: true };
}

function edge(from: string, to: string, index: number, points: Point[], label?: string, labelAt?: Point): PlacedEdge {
  const runs = points.slice(1).map((p, i) => ({ x1: points[i]!.x, y1: points[i]!.y, x2: p.x, y2: p.y }));
  const placed: PlacedEdge = { key: `${from}>${to}`, from, to, index, route: 'direct', points, runs };
  if (label !== undefined) {
    placed.label = label;
    placed.labelAt = labelAt!;
    placed.labelWidth = 40;
  }
  return placed;
}

/** All four kinds, one and two line labels, labelled and unlabelled links, one isolated node. */
const LAYOUT: Layout = {
  viewBox: { x: 0, y: 0, width: 800, height: 480 },
  nodes: [
    node('start', 'start', 'Begin', 0, 0),
    node('cfg', 'step', 'Configure IdP', 1, 0),
    node('pilot', 'decision', 'Pilot passed?', 2, 0),
    node('enforce', 'step', 'Enforce SSO for every account', 3, 0, ['Enforce SSO for', 'every account']),
    node('done', 'end', 'Done', 3, 1),
    node('loose', 'step', 'Spare', 0, 2),
  ],
  edges: [
    edge('start', 'cfg', 0, [{ x: 176, y: 80 }, { x: 224, y: 80 }]),
    edge('cfg', 'pilot', 1, [{ x: 376, y: 80 }, { x: 424, y: 80 }]),
    edge('pilot', 'enforce', 2, [{ x: 576, y: 80 }, { x: 624, y: 80 }], 'Yes', { x: 600, y: 80 }),
    edge('enforce', 'done', 3, [{ x: 700, y: 114 }, { x: 700, y: 206 }], 'Then', { x: 700, y: 160 }),
    edge('pilot', 'cfg', 4, [{ x: 500, y: 114 }, { x: 500, y: 140 }, { x: 300, y: 140 }, { x: 300, y: 114 }], 'No', { x: 400, y: 140 }),
  ],
};

const options = [{}, { palette: 'paper' as const }, { motion: true }, { palette: 'paper' as const, motion: true, title: 'SSO rollout' }];

function walk(root: SceneElement, visit: (e: SceneElement, parent: SceneElement | null) => void, parent: SceneElement | null = null): void {
  visit(root, parent);
  for (const child of root.children) if (!isText(child)) walk(child, visit, root);
}

const elements = (root: SceneElement): SceneElement[] => {
  const all: SceneElement[] = [];
  walk(root, (e) => all.push(e));
  return all;
};

const kids = (e: SceneElement): SceneElement[] => e.children.filter((c): c is SceneElement => !isText(c));
const part = (root: SceneElement, name: string): SceneElement => kids(root).find((c) => c.attrs['data-part'] === name)!;
const textOf = (e: SceneElement): string => e.children.map((c) => (isText(c) ? c.value : textOf(c))).join('');

/** Deep copy with the named attributes removed everywhere. */
function without(e: SceneElement, names: string[]): SceneElement {
  const attrs = Object.fromEntries(Object.entries(e.attrs).filter(([key]) => !names.includes(key)));
  return {
    tag: e.tag,
    attrs,
    children: e.children.map((c) => (isText(c) ? c : without(c, names))),
  };
}

describe('sceneFromLayout root', () => {
  it('sets the root svg attributes and viewBox string', () => {
    const root = sceneFromLayout(LAYOUT);
    expect(root.tag).toBe('svg');
    expect(root.attrs).toEqual({
      xmlns: 'http://www.w3.org/2000/svg',
      viewBox: '0 0 800 480',
      width: '100%',
      role: 'img',
      'aria-label': 'Process map',
      'font-family': 'Inter, sans-serif',
      'text-anchor': 'middle',
    });
  });

  it('reads the viewBox from a trimmed layout', () => {
    const trimmed: Layout = { ...LAYOUT, viewBox: { x: 0, y: 160, width: 800, height: 320 } };
    expect(sceneFromLayout(trimmed).attrs.viewBox).toBe('0 160 800 320');
  });

  it('puts title then desc first, with the custom title in aria-label', () => {
    const root = sceneFromLayout(LAYOUT, { title: 'SSO rollout' });
    const [title, desc] = kids(root);
    expect(title!.tag).toBe('title');
    expect(title!.children).toEqual([{ tag: '#text', value: 'SSO rollout' }]);
    expect(desc!.tag).toBe('desc');
    expect(root.attrs['aria-label']).toBe('SSO rollout');
  });

  it('defaults the title to Process map', () => {
    expect(textOf(kids(sceneFromLayout(LAYOUT))[0]!)).toBe('Process map');
  });

  it('describes every link in order, then isolated nodes', () => {
    const desc = kids(sceneFromLayout(LAYOUT))[1]!;
    expect(desc.children).toHaveLength(1);
    expect(textOf(desc)).toBe(
      'Begin leads to Configure IdP. Configure IdP leads to Pilot passed?. Pilot passed? leads to Enforce SSO for every account (Yes). ' +
        'Enforce SSO for every account leads to Done (Then). Pilot passed? leads to Configure IdP (No). Spare has no links.',
    );
  });

  it('describes a lone node', () => {
    const lone: Layout = { viewBox: LAYOUT.viewBox, nodes: [node('a', 'step', 'Only', 0, 0)], edges: [] };
    expect(textOf(kids(sceneFromLayout(lone))[1]!)).toBe('Only has no links.');
  });

  it('draws edges first, then nodes on top', () => {
    const root = sceneFromLayout(LAYOUT);
    const groups = kids(root).filter((c) => c.tag === 'g');
    expect(groups.map((g) => g.attrs['data-part'])).toEqual(['edges', 'nodes']);
    expect(kids(root).indexOf(part(root, 'edges'))).toBeLessThan(kids(root).indexOf(part(root, 'nodes')));
  });
});

describe('sceneFromLayout allow-list', () => {
  for (const opts of options) {
    it(`uses only SCENE_TAGS and SCENE_ATTRS (${JSON.stringify(opts)})`, () => {
      const tags = new Set<string>(SCENE_TAGS);
      const attrs = new Set<string>(SCENE_ATTRS);
      for (const e of elements(sceneFromLayout(LAYOUT, opts))) {
        expect(tags.has(e.tag), `tag ${e.tag}`).toBe(true);
        for (const name of Object.keys(e.attrs)) expect(attrs.has(name), `attr ${name} on ${e.tag}`).toBe(true);
      }
    });
  }

  it('never emits class, style, id, href, animation or event attributes', () => {
    const banned = /^(class|style|id|href|xlink:href|on.*|transition|animation.*|marker-.*)$/;
    for (const e of elements(sceneFromLayout(LAYOUT, { motion: true }))) {
      for (const name of Object.keys(e.attrs)) expect(name).not.toMatch(banned);
    }
  });

  it('puts text only as text nodes under text, title and desc', () => {
    walk(sceneFromLayout(LAYOUT), (e) => {
      for (const child of e.children) {
        if (isText(child)) expect(['text', 'title', 'desc']).toContain(e.tag);
      }
    });
  });

  it('keeps hostile and entity-like labels as literal text', () => {
    const evil = '<script>alert(1)</script>';
    const layout: Layout = {
      viewBox: LAYOUT.viewBox,
      nodes: [node('a', 'step', evil, 0, 0, [evil]), node('b', 'decision', 'Q&amp;A', 1, 0, ['Q&amp;A'])],
      edges: [edge('a', 'b', 0, [{ x: 176, y: 80 }, { x: 224, y: 80 }], '&amp;', { x: 200, y: 80 })],
    };
    const root = sceneFromLayout(layout, { title: evil });
    const values: string[] = [];
    walk(root, (e) => {
      for (const c of e.children) if (isText(c)) values.push(c.value);
    });
    expect(values).toContain(evil);
    expect(values).toContain('Q&amp;A');
    expect(values).toContain('&amp;');
    expect(root.attrs['aria-label']).toBe(evil);
    // No element other than the allow-list ever appears, so the script text cannot become a tag.
    expect(elements(root).some((e) => (e.tag as string) === 'script')).toBe(false);
    expect(textOf(kids(root)[1]!)).toBe('<script>alert(1)</script> leads to Q&amp;A (&amp;).');
  });
});

describe('sceneFromLayout determinism and options', () => {
  it('returns deep-equal trees for the same input', () => {
    for (const opts of options) expect(sceneFromLayout(LAYOUT, opts)).toEqual(sceneFromLayout(LAYOUT, opts));
  });

  it('does not mutate the layout', () => {
    const before = JSON.stringify(LAYOUT);
    sceneFromLayout(LAYOUT, { motion: true, palette: 'paper' });
    expect(JSON.stringify(LAYOUT)).toBe(before);
  });

  it('motion only adds data-reveal indexes; geometry and the full path are present on frame zero', () => {
    const off = sceneFromLayout(LAYOUT, { motion: false });
    const on = sceneFromLayout(LAYOUT, { motion: true });
    expect(without(on, ['data-reveal'])).toEqual(off);
    const edges = kids(part(on, 'edges'));
    expect(edges.map((g) => g.attrs['data-reveal'])).toEqual([0, 1, 2, 3, 4]);
    expect(kids(part(off, 'edges')).every((g) => g.attrs['data-reveal'] === undefined)).toBe(true);
    for (const g of kids(part(on, 'edges'))) {
      const line = kids(g)[0]!;
      expect(line.tag).toBe('path');
      expect(line.attrs.fill).toBe('none');
      expect(String(line.attrs.d).startsWith('M')).toBe(true);
    }
  });

  it('motion indexes follow the layout edge index, not the array position', () => {
    const shuffled: Layout = { ...LAYOUT, edges: [...LAYOUT.edges].reverse() };
    const reveal = kids(part(sceneFromLayout(shuffled, { motion: true }), 'edges')).map((g) => g.attrs['data-reveal']);
    expect(reveal).toEqual([4, 3, 2, 1, 0]);
  });

  it('paper and screen differ only in colour attributes', () => {
    const screen = sceneFromLayout(LAYOUT, { palette: 'screen' });
    const paper = sceneFromLayout(LAYOUT, { palette: 'paper' });
    expect(screen).not.toEqual(paper);
    expect(without(screen, ['fill', 'stroke'])).toEqual(without(paper, ['fill', 'stroke']));
    expect(sceneFromLayout(LAYOUT)).toEqual(screen);
  });

  it('uses the design-system paper colours', () => {
    const paper = sceneFromLayout(LAYOUT, { palette: 'paper' });
    const byId = (id: string) => kids(part(paper, 'nodes')).find((g) => g.attrs['data-node'] === id)!;
    const shape = (id: string) => kids(byId(id))[0]!;
    const caption = (id: string) => kids(byId(id))[1]!;
    expect(shape('cfg').attrs).toMatchObject({ fill: '#FFFFFF', stroke: '#637373' });
    expect(caption('cfg').attrs.fill).toBe('#637373');
    expect(shape('pilot').attrs).toMatchObject({ fill: '#FFF9EF', stroke: '#946120' });
    expect(caption('pilot').attrs.fill).toBe('#946120');
    expect(shape('start').attrs).toMatchObject({ fill: '#E6F4EF', stroke: '#086C5E' });
    expect(caption('done').attrs.fill).toBe('#086C5E');
    expect(kids(byId('cfg'))[2]!.attrs.fill).toBe('#202F32');
    const line = kids(kids(part(paper, 'edges'))[0]!)[0]!;
    expect(line.attrs.stroke).toBe('#637373');
  });
});

describe('sceneFromLayout nodes', () => {
  const root = sceneFromLayout(LAYOUT);
  const nodes = kids(part(root, 'nodes'));
  const byId = (id: string) => nodes.find((g) => g.attrs['data-node'] === id)!;

  it('keeps stable data-node keys in layout order, with kind and transform', () => {
    expect(nodes.map((g) => g.attrs['data-node'])).toEqual(['start', 'cfg', 'pilot', 'enforce', 'done', 'loose']);
    expect(byId('pilot').attrs).toEqual({ 'data-node': 'pilot', 'data-kind': 'decision', transform: 'translate(500 80)' });
    expect(byId('done').attrs.transform).toBe('translate(700 240)');
  });

  it('draws start and end as pills, steps as rx 12 boxes, decisions as hexagons', () => {
    const box = { x: -NODE_W / 2, y: -NODE_H / 2, width: NODE_W, height: NODE_H };
    expect(kids(byId('start'))[0]).toMatchObject({ tag: 'rect', attrs: { ...box, rx: 34 } });
    expect(kids(byId('done'))[0]).toMatchObject({ tag: 'rect', attrs: { ...box, rx: 34 } });
    expect(kids(byId('cfg'))[0]).toMatchObject({ tag: 'rect', attrs: { ...box, rx: 12 } });
    expect(kids(byId('pilot'))[0]).toMatchObject({ tag: 'path', attrs: { d: 'M-76 0L-60 -34H60L76 0L60 34H-60Z' } });
  });

  it('writes the kind caption and one label line for one-line labels', () => {
    const texts = kids(byId('cfg')).filter((c) => c.tag === 'text');
    expect(texts).toHaveLength(2);
    expect(textOf(texts[0]!)).toBe('STEP');
    expect(texts[0]!.attrs).toMatchObject({ y: -14, 'font-size': 9, 'font-weight': 700, 'letter-spacing': 1.2 });
    expect(textOf(texts[1]!)).toBe('Configure IdP');
    expect(texts[1]!.attrs).toMatchObject({ y: 8, 'font-size': 14, 'font-weight': 600 });
  });

  it('shifts the caption and splits two-line labels', () => {
    const texts = kids(byId('enforce')).filter((c) => c.tag === 'text');
    expect(texts).toHaveLength(3);
    expect(texts[0]!.attrs.y).toBe(-19);
    expect(texts.slice(1).map(textOf)).toEqual(['Enforce SSO for', 'every account']);
    expect(texts.slice(1).map((t) => t.attrs.y)).toEqual([3, 20]);
  });

  it('captions each kind', () => {
    const caption = (id: string) => textOf(kids(byId(id))[1]!);
    expect([caption('start'), caption('cfg'), caption('pilot'), caption('done')]).toEqual(['START', 'STEP', 'CHECK', 'END']);
  });
});

describe('sceneFromLayout edges', () => {
  const root = sceneFromLayout(LAYOUT);
  const groups = kids(part(root, 'edges'));

  it('keeps stable data-edge keys in layout order', () => {
    expect(groups.map((g) => g.attrs['data-edge'])).toEqual([
      'start>cfg',
      'cfg>pilot',
      'pilot>enforce',
      'enforce>done',
      'pilot>cfg',
    ]);
  });

  it('draws the line from the points, with no markers or ids', () => {
    const [line] = kids(groups[0]!);
    expect(line!.attrs).toEqual({ d: 'M176 80H224', fill: 'none', stroke: '#637373', 'stroke-width': 1.6, 'stroke-linejoin': 'round' });
    const routed = kids(groups[4]!)[0]!;
    expect(routed.attrs.d).toBe('M500 114V140H300V114');
  });

  it('adds a pill and centred label only for labelled edges', () => {
    expect(kids(groups[0]!).map((c) => c.tag)).toEqual(['path', 'path']);
    const labelled = kids(groups[2]!);
    expect(labelled.map((c) => c.tag)).toEqual(['path', 'path', 'rect', 'text']);
    expect(labelled[2]!.attrs).toEqual({ x: 580, y: 71, width: 40, height: EDGE_LABEL_H, rx: 9, fill: '#FFFFFF' });
    expect(labelled[3]!.attrs).toMatchObject({
      x: 600,
      y: 80,
      'dominant-baseline': 'central',
      'font-size': 12,
      'font-weight': 400,
    });
    expect(textOf(labelled[3]!)).toBe('Yes');
  });

  it('puts the pill before its text so the text stays visible', () => {
    const tags = kids(groups[3]!).map((c) => c.tag);
    expect(tags.indexOf('rect')).toBeLessThan(tags.indexOf('text'));
  });

  describe('arrowhead', () => {
    const directions: [string, Point[]][] = [
      ['right', [{ x: 176, y: 80 }, { x: 224, y: 80 }]],
      ['left', [{ x: 224, y: 80 }, { x: 176, y: 80 }]],
      ['down', [{ x: 100, y: 114 }, { x: 100, y: 206 }]],
      ['up', [{ x: 100, y: 206 }, { x: 100, y: 114 }]],
      ['routed, last run up', [{ x: 500, y: 114 }, { x: 500, y: 140 }, { x: 300, y: 140 }, { x: 300, y: 114 }]],
    ];
    for (const [name, points] of directions) {
      it(`has its tip on the last point (${name})`, () => {
        const layout: Layout = {
          viewBox: LAYOUT.viewBox,
          nodes: [node('a', 'step', 'A', 0, 0), node('b', 'step', 'B', 1, 0)],
          edges: [edge('a', 'b', 0, points)],
        };
        const [group] = kids(part(sceneFromLayout(layout), 'edges'));
        const arrow = kids(group!)[1]!;
        expect(arrow.tag).toBe('path');
        expect(arrow.attrs.fill).toBe('#637373');
        expect(arrow.attrs.stroke).toBeUndefined();
        const d = String(arrow.attrs.d);
        expect(d).toMatch(/^M[^LZ]+L[^LZ]+L[^LZ]+Z$/);
        const n = d.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
        expect(n).toHaveLength(6);
        const [tx, ty, ax, ay, bx, by] = n as [number, number, number, number, number, number];
        const last = points.at(-1)!;
        const prev = points.at(-2)!;
        expect({ x: tx, y: ty }).toEqual(last);
        // Direction of the last run.
        const ux = Math.sign(last.x - prev.x);
        const uy = Math.sign(last.y - prev.y);
        // Base centre sits ARROW_LENGTH behind the tip along the run; corners straddle it.
        const base = { x: (ax + bx) / 2, y: (ay + by) / 2 };
        expect(base).toEqual({ x: last.x - ux * ARROW_LENGTH, y: last.y - uy * ARROW_LENGTH });
        expect(Math.hypot(ax - bx, ay - by)).toBeCloseTo(2 * ARROW_HALF_WIDTH, 6);
        expect((ax - base.x) * ux + (ay - base.y) * uy).toBeCloseTo(0, 6);
      });
    }
  });
});

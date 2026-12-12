/** Phase 7.5d Refresh: carrying an edit layer from one original onto another (screenshot swap). */
import { describe, expect, it } from 'vitest';
import { EditLayerSchema } from '@snapdoc/contracts';
import type { Box, EditItem, EditLayer, Pt } from '@snapdoc/contracts';
import { drawableItem, getTool, projectionFor, reprojectLayer } from '../src/index';
import type { LayerSource, Placement, Projection } from '../src/index';
import { CROP, ITEMS as ALL_ITEMS, allToolsItems, layerOf } from './fixtures';

const PLACEMENTS: Placement[] = ['stretch', 'fit', 'fill'];

// The seven tools this suite spells out. Tools added later (mask) own their projection tests.
const OWN = new Set(['rect', 'ellipse', 'arrow', 'text', 'blur', 'step', 'spotlight']);
const ITEMS = Object.fromEntries(Object.entries(ALL_ITEMS).filter(([, i]) => OWN.has(i.type)));
const ownItems = () => allToolsItems().filter((i) => OWN.has(i.type));

const A: LayerSource = { sha256: 'a'.repeat(64), width: 2560, height: 1440 };
/** Same aspect, larger. */
const B: LayerSource = { sha256: 'b'.repeat(64), width: 3840, height: 2160 };
/** 4:3, so the aspect changes (and fit / fill differ from stretch). */
const C: LayerSource = { sha256: 'c'.repeat(64), width: 1920, height: 1440 };
/** Both axes grow, by different factors. */
const D: LayerSource = { sha256: 'd'.repeat(64), width: 3840, height: 1800 };
/** Smaller, same aspect. */
const E: LayerSource = { sha256: 'e'.repeat(64), width: 1280, height: 720 };

const r2 = (n: number) => Math.round(n * 100) / 100;
const clone = <T>(v: T): T => structuredClone(v);

function mapPt(p: Pt, proj: Projection): Pt {
  const q = proj.pt(p);
  return { x: r2(q.x), y: r2(q.y) };
}

function mapBox(b: Box, proj: Projection): Box {
  const a = proj.pt({ x: b.x, y: b.y });
  const c = proj.pt({ x: b.x + b.w, y: b.y + b.h });
  return { x: r2(Math.min(a.x, c.x)), y: r2(Math.min(a.y, c.y)), w: r2(Math.abs(c.x - a.x)), h: r2(Math.abs(c.y - a.y)) };
}

/** The mapping written out per tool, independently of the tools' own `project`. */
function expectedItem(item: EditItem, proj: Projection): EditItem {
  const it: any = item;
  const len = (v: number) => r2(v * proj.scale);
  switch (item.type) {
    case 'rect':
    case 'ellipse':
      return { ...it, box: mapBox(it.box, proj), style: { ...it.style, width: len(it.style.width) } } as EditItem;
    case 'arrow':
      return { ...it, from: mapPt(it.from, proj), to: mapPt(it.to, proj), style: { ...it.style, width: len(it.style.width) } } as EditItem;
    case 'text':
    case 'step':
      return { ...it, at: mapPt(it.at, proj), size: len(it.size) } as EditItem;
    case 'blur':
      return { ...it, box: mapBox(it.box, proj), block: len(it.block) } as EditItem;
    case 'spotlight':
      return { ...it, box: mapBox(it.box, proj) } as EditItem;
    default:
      throw new Error(`no expectation for ${item.type}`);
  }
}

/** Every number in `v`, depth first. */
function numbersIn(v: unknown, out: number[] = []): number[] {
  if (typeof v === 'number') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => numbersIn(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => numbersIn(x, out));
  return out;
}

/** Same shape and strings, numbers within `tol`. Returns the first mismatch or null. */
function firstDiff(a: unknown, b: unknown, tol: number, path = ''): string | null {
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.abs(a - b) <= tol + 1e-9 ? null : `${path}: ${a} vs ${b}`;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${path}: length`;
    for (let i = 0; i < a.length; i++) {
      const d = firstDiff(a[i], b[i], tol, `${path}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).sort();
    const kb = Object.keys(b).sort();
    if (ka.join() !== kb.join()) return `${path}: keys ${ka} vs ${kb}`;
    for (const k of ka) {
      const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], tol, `${path}.${k}`);
      if (d) return d;
    }
    return null;
  }
  return a === b ? null : `${path}: ${String(a)} vs ${String(b)}`;
}

describe('projectionFor', () => {
  it('stretch maps each axis on its own; lengths use the geometric mean', () => {
    const p = projectionFor(A, C, 'stretch');
    expect(p.pt({ x: 100, y: 200 })).toEqual({ x: 75, y: 200 });
    expect(p.pt({ x: 2560, y: 1440 })).toEqual({ x: 1920, y: 1440 });
    expect(p.scale).toBeCloseTo(Math.sqrt(0.75), 12);
  });

  it('fit scales by the smaller factor and centres', () => {
    const p = projectionFor(A, C, 'fit');
    expect(p.scale).toBe(0.75);
    expect(p.pt({ x: 0, y: 0 })).toEqual({ x: 0, y: 180 });
    expect(p.pt({ x: 2560, y: 1440 })).toEqual({ x: 1920, y: 1260 });
  });

  it('fill scales by the larger factor and centres', () => {
    const p = projectionFor(A, C, 'fill');
    expect(p.scale).toBe(1);
    expect(p.pt({ x: 0, y: 0 })).toEqual({ x: -320, y: 0 });
    expect(p.pt({ x: 2560, y: 1440 })).toEqual({ x: 2240, y: 1440 });
  });

  it('is the identity onto the same size, in every placement', () => {
    for (const placement of PLACEMENTS) {
      const p = projectionFor(A, A, placement);
      expect(p.scale).toBe(1);
      expect(p.pt({ x: 12.5, y: 99 })).toEqual({ x: 12.5, y: 99 });
    }
  });

  it('all placements agree when the aspect is unchanged', () => {
    const stretch = projectionFor(A, B, 'stretch');
    for (const placement of ['fit', 'fill'] as const) {
      const p = projectionFor(A, B, placement);
      expect(p.scale).toBeCloseTo(stretch.scale, 12);
      expect(p.pt({ x: 321, y: 654 }).x).toBeCloseTo(stretch.pt({ x: 321, y: 654 }).x, 9);
      expect(p.pt({ x: 321, y: 654 }).y).toBeCloseTo(stretch.pt({ x: 321, y: 654 }).y, 9);
    }
  });
});

describe('reprojectLayer: every tool, every placement', () => {
  const types = Object.keys(ITEMS);

  it('covers every tool that has a fixture', () => {
    const covered = new Set(Object.values(ITEMS).map((i) => i.type));
    for (const t of ['rect', 'ellipse', 'arrow', 'text', 'blur', 'step', 'spotlight']) expect(covered.has(t)).toBe(true);
  });

  for (const placement of PLACEMENTS) {
    for (const to of [B, C, E]) {
      for (const key of types) {
        it(`${key} -> ${to.width}x${to.height} (${placement})`, () => {
          const item = ITEMS[key]!;
          const layer = layerOf(A, [clone(item)], null);
          const before = clone(layer);
          const { layer: out } = reprojectLayer(layer, to, placement);
          expect(layer).toEqual(before);
          expect(out.source).toEqual(to);
          expect(out.items).toHaveLength(1);
          const got = out.items[0]!;
          expect(got).toEqual(expectedItem(item, projectionFor(A, to, placement)));
          expect(got.id).toBe(item.id);
          expect(getTool(item.type)!.schema.safeParse(got).success).toBe(true);
          for (const n of numbersIn(got)) expect(Math.abs(n * 100 - Math.round(n * 100))).toBeLessThan(1e-6);
          expect(EditLayerSchema.safeParse(out).success).toBe(true);
        });
      }
    }
  }

  it('keeps text strings and step numbers', () => {
    const { layer } = reprojectLayer(layerOf(A, [ITEMS['text']!, ITEMS['step-wide']!], null), C, 'fit');
    expect((layer.items[0] as any).text).toBe('Check this IBAN\nsecond line');
    expect((layer.items[0] as any).plate).toBe('#ffffff');
    expect((layer.items[1] as any).n).toBe(128);
  });

  it('scales lengths by the placement scale and never below a positive value', () => {
    const tiny: EditItem = { id: 'tiny', type: 'rect', box: { x: 10, y: 10, w: 20, h: 20 }, style: { color: '#000', width: 0.01 } };
    const { layer } = reprojectLayer(layerOf(A, [tiny], null), { sha256: 'f'.repeat(64), width: 64, height: 36 }, 'stretch');
    const got = layer.items[0] as any;
    expect(got.style.width).toBeGreaterThan(0);
    expect(got.box.w).toBeGreaterThan(0);
    expect(got.box.h).toBeGreaterThan(0);
  });

  it('keeps ids and z-order, and carries extra fields and unknown layer keys', () => {
    const items = ownItems();
    const layer = { ...layerOf(A, items), note: { keep: true } } as EditLayer;
    const { layer: out } = reprojectLayer(layer, C, 'fit');
    expect(out.items.map((i) => i.id)).toEqual(items.map((i) => i.id));
    expect(out.items.map((i) => i.type)).toEqual(items.map((i) => i.type));
    expect((out as any).note).toEqual({ keep: true });
    expect(out.schema).toBe(1);
  });

  it('does not alias the input or the target', () => {
    const layer = layerOf(A, [ITEMS['rect']!, { id: 'u', type: 'future', deep: { a: [1, 2] } }], CROP);
    const { layer: out } = reprojectLayer(layer, B, 'stretch');
    expect(out.source).not.toBe(B);
    (out.items[1] as any).deep.a.push(3);
    (out.items[0] as any).box.x = -1;
    expect((layer.items[1] as any).deep.a).toEqual([1, 2]);
    expect((layer.items[0] as any).box.x).toBe(548);
  });
});

describe('reprojectLayer: tools without project', () => {
  it('translates the item so its bounds centre lands on the projected centre', () => {
    const rect = getTool('rect')!;
    const saved = rect.project;
    try {
      rect.project = undefined;
      const item = ITEMS['rect']!; // box 548,400 904x70, centre (1000, 435)
      const { layer } = reprojectLayer(layerOf(A, [item], null), B, 'stretch');
      const got = layer.items[0] as any;
      expect(got.box).toEqual({ x: 1048, y: 617.5, w: 904, h: 70 });
      expect(got.style).toEqual((item as any).style);
    } finally {
      rect.project = saved;
    }
  });
});

describe('aspectChanged', () => {
  const at = (width: number, height: number): LayerSource => ({ sha256: '1'.repeat(64), width, height });
  const flag = (to: LayerSource) => reprojectLayer(layerOf(A, [], null), to, 'stretch').aspectChanged;

  it('is false for the same ratio at another size', () => {
    expect(flag(B)).toBe(false);
    expect(flag(E)).toBe(false);
    expect(flag(A)).toBe(false);
  });

  it('is false up to 0.5 % and true beyond it', () => {
    expect(flag(at(2570, 1440))).toBe(false); // +0.39 %
    expect(flag(at(2550, 1440))).toBe(false); // -0.39 %
    expect(flag(at(2540, 1440))).toBe(true); // -0.78 %
  });

  it('is true for a real change', () => {
    expect(flag(C)).toBe(true);
    expect(flag(at(2576, 1440))).toBe(true); // +0.62 %
    expect(flag(at(1440, 2560))).toBe(true);
  });
});

describe('crop', () => {
  it('null stays null in every placement', () => {
    for (const placement of PLACEMENTS) {
      expect(reprojectLayer(layerOf(A, [], null), C, placement).layer.crop).toBeNull();
    }
  });

  it('maps both corners and snaps to whole pixels', () => {
    const { layer } = reprojectLayer(layerOf(A, [], CROP), B, 'stretch');
    expect(layer.crop).toEqual({ x: 810, y: 570, w: 1050, h: 510 });
    const odd = reprojectLayer(layerOf(A, [], { x: 101, y: 33, w: 333, h: 77 }), { sha256: 'f'.repeat(64), width: 1000, height: 600 }, 'stretch');
    const c = odd.layer.crop!;
    for (const n of [c.x, c.y, c.w, c.h]) expect(Number.isInteger(n)).toBe(true);
    expect(c.w).toBeGreaterThanOrEqual(1);
    expect(c.h).toBeGreaterThanOrEqual(1);
  });

  it('follows fit and fill offsets', () => {
    const crop = { x: 400, y: 200, w: 800, h: 400 };
    expect(reprojectLayer(layerOf(A, [], crop), C, 'fit').layer.crop).toEqual({ x: 300, y: 330, w: 600, h: 300 });
    expect(reprojectLayer(layerOf(A, [], crop), C, 'fill').layer.crop).toEqual({ x: 80, y: 200, w: 800, h: 400 });
  });

  it('clamps to the new image', () => {
    // fill onto 4:3 shifts x by -320: the left 320 px of the old image fall off.
    const left = reprojectLayer(layerOf(A, [], { x: 0, y: 0, w: 500, h: 300 }), C, 'fill').layer.crop!;
    expect(left).toEqual({ x: 0, y: 0, w: 180, h: 300 });
    // A window that lies wholly outside collapses to the nearest 1 px sliver inside the image.
    const gone = reprojectLayer(layerOf(A, [], { x: 0, y: 0, w: 100, h: 100 }), C, 'fill').layer.crop!;
    expect(gone.x).toBe(0);
    expect(gone.w).toBeGreaterThanOrEqual(1);
    for (const c of [left, gone]) {
      expect(c.x + c.w).toBeLessThanOrEqual(C.width);
      expect(c.y + c.h).toBeLessThanOrEqual(C.height);
    }
  });

  it('a crop of the whole image becomes null', () => {
    const full = { x: 0, y: 0, w: A.width, h: A.height };
    expect(reprojectLayer(layerOf(A, [], full), B, 'stretch').layer.crop).toBeNull();
    expect(reprojectLayer(layerOf(A, [], full), C, 'stretch').layer.crop).toBeNull();
    expect(reprojectLayer(layerOf(A, [], full), E, 'fit').layer.crop).toBeNull();
    // fill covers the new image with the old one: a crop reaching the old edges covers all of it.
    expect(reprojectLayer(layerOf(A, [], full), C, 'fill').layer.crop).toBeNull();
    // fit leaves bands: the whole old image maps to a window, not to the whole new image.
    expect(reprojectLayer(layerOf(A, [], full), C, 'fit').layer.crop).toEqual({ x: 0, y: 180, w: 1920, h: 1080 });
  });
});

describe('offImage', () => {
  const rectAt = (id: string, x: number, w = 200): EditItem => ({
    id,
    type: 'rect',
    box: { x, y: 100, w, h: 50 },
    style: { color: '#e5484d', width: 4 },
  });

  it('lists items that fall wholly outside the new image, and keeps them', () => {
    // fill onto 4:3 shifts x by -320: [0,200] -> [-320,-120] (off); [300,500] -> [-20,180] (partly on).
    const layer = layerOf(A, [rectAt('gone', 0), rectAt('edge', 300), rectAt('mid', 1000)], null);
    const { layer: out, offImage } = reprojectLayer(layer, C, 'fill');
    expect(offImage).toEqual(['gone']);
    expect(out.items.map((i) => i.id)).toEqual(['gone', 'edge', 'mid']);
  });

  it('counts an item that only touches the border as off', () => {
    const layer = layerOf(A, [rectAt('touch', 120)], null); // -320 + 120 = -200 .. 0
    expect(reprojectLayer(layer, C, 'fill').offImage).toEqual(['touch']);
  });

  it('is empty when everything lands on the image', () => {
    expect(reprojectLayer(layerOf(A, ownItems(), null), B, 'stretch').offImage).toEqual([]);
    expect(reprojectLayer(layerOf(A, ownItems(), null), E, 'fit').offImage).toEqual([]);
  });

  it('flags a point item (text) pushed out, using its projected bounds', () => {
    const t: EditItem = { id: 't', type: 'text', at: { x: 40, y: 600 }, text: 'Hi', size: 40, color: '#000' };
    expect(reprojectLayer(layerOf(A, [t], null), C, 'fill').offImage).toEqual(['t']);
    expect(reprojectLayer(layerOf(A, [t], null), C, 'fit').offImage).toEqual([]);
  });

  it('never flags unknown items (no bounds to judge)', () => {
    const u: EditItem = { id: 'u', type: 'future', at: { x: -9999, y: -9999 } };
    expect(reprojectLayer(layerOf(A, [u], null), B, 'stretch').offImage).toEqual([]);
  });
});

describe('unknown and unusable items', () => {
  it('unknown types pass through untouched, in place', () => {
    const unknown: EditItem = { id: 'u1', type: 'laser', at: { x: 10.123456, y: 20 }, weird: [1, { z: 2.5 }] };
    const items = [ITEMS['rect']!, unknown, ITEMS['step']!];
    const { layer } = reprojectLayer(layerOf(A, items, null), B, 'stretch');
    expect(layer.items[1]).toEqual(unknown);
    expect(layer.items[1]).not.toBe(unknown);
    expect(layer.items.map((i) => i.id)).toEqual(['r1', 'u1', 's1']);
  });

  it('a known item that fails its schema and has no fail-closed form is kept as it was', () => {
    const broken: EditItem = { id: 'bad', type: 'rect', box: 'nope' };
    const { layer, offImage } = reprojectLayer(layerOf(A, [broken], null), B, 'stretch');
    expect(layer.items[0]).toEqual(broken);
    expect(offImage).toEqual([]);
  });
});

describe('malformed blur stays fail-closed', () => {
  const malformed: EditItem = { id: 'bm', type: 'blur', box: { x: 100.3, y: 50.1, w: 200, h: 40 }, mode: 'pixelate', block: -4 };
  const unusable: EditItem = { id: 'bu', type: 'blur', mode: 'mosaic' };

  it('maps the solid box it is drawn as, never mutates the input, and validates', () => {
    const layer = layerOf(A, [malformed, unusable], null);
    const before = clone(layer);
    expect(getTool('blur')!.schema.safeParse(malformed).success).toBe(false);
    for (const placement of PLACEMENTS) {
      const { layer: out } = reprojectLayer(layer, C, placement);
      expect(layer).toEqual(before);
      expect(EditLayerSchema.safeParse(out).success).toBe(true);
      const proj = projectionFor(A, C, placement);
      const drawn = drawableItem(out.items[0]!) as any;
      expect(drawn).not.toBeNull();
      expect(drawn.type).toBe('blur');
      expect(drawn.mode).toBe('solid');
      expect(drawn.box).toEqual(mapBox((malformed as any).box, proj));
      // No usable box: nothing was drawn before and nothing is drawn after.
      expect(out.items[1]).toEqual(unusable);
      expect(drawableItem(out.items[1]!)).toBeNull();
    }
  });

  it('a negative box still becomes a solid box over the same pixels', () => {
    const flipped: EditItem = { id: 'bf', type: 'blur', box: { x: 300, y: 200, w: -100, h: -50 }, mode: 'mosaic', block: 8 };
    const { layer } = reprojectLayer(layerOf(A, [flipped], null), B, 'stretch');
    const drawn = drawableItem(layer.items[0]!) as any;
    expect(drawn.mode).toBe('solid');
    expect(drawn.box).toEqual({ x: 300, y: 225, w: 150, h: 75 });
  });
});

describe('round trip', () => {
  const items = ownItems();

  for (const mid of [B, D, { sha256: '9'.repeat(64), width: 5120, height: 2880 }]) {
    it(`stretch ${A.width}x${A.height} -> ${mid.width}x${mid.height} -> back, within 0.01 px`, () => {
      const layer = layerOf(A, items, CROP);
      const out = reprojectLayer(reprojectLayer(layer, mid, 'stretch').layer, A, 'stretch').layer;
      expect(out.source).toEqual(A);
      expect(out.crop).toEqual(CROP);
      expect(out.items).toHaveLength(items.length);
      expect(firstDiff(out.items, items, 0.01)).toBeNull();
    });
  }

  it('also holds going smaller and back, within the rounding the first step adds', () => {
    // Shrinking to half then restoring doubles the 0.005 rounding of the small image: 0.015 worst case.
    const out = reprojectLayer(reprojectLayer(layerOf(A, items, CROP), E, 'stretch').layer, A, 'stretch').layer;
    expect(firstDiff(out.items, items, 0.015)).toBeNull();
  });

  it('each tool on its own', () => {
    for (const key of Object.keys(ITEMS)) {
      const one = layerOf(A, [ITEMS[key]!], null);
      const out = reprojectLayer(reprojectLayer(one, D, 'stretch').layer, A, 'stretch').layer;
      expect(firstDiff(out.items, one.items, 0.01), key).toBeNull();
    }
  });
});

describe('determinism', () => {
  it('same layer, same target: byte-identical output, any number of times', () => {
    const layer = layerOf(A, ownItems(), CROP);
    for (const placement of PLACEMENTS) {
      const first = JSON.stringify(reprojectLayer(layer, C, placement));
      for (let i = 0; i < 3; i++) expect(JSON.stringify(reprojectLayer(layer, C, placement))).toBe(first);
    }
  });

  it('reprojecting an already reprojected layer onto its own size changes nothing', () => {
    const once = reprojectLayer(layerOf(A, ownItems(), CROP), C, 'fit').layer;
    const again = reprojectLayer(once, C, 'fit').layer;
    expect(again).toEqual(once);
  });
});

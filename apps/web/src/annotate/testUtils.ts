import type { EditItem, EditLayer } from '@snapdoc/contracts';

export const SHA = 'a'.repeat(64);

export function layerOf(items: EditItem[] = [], crop: EditLayer['crop'] = null): EditLayer {
  return { schema: 1, source: { sha256: SHA, width: 1000, height: 500 }, crop, items };
}

export const rectItem = (id: string, x = 10, y = 10): EditItem => ({
  id,
  type: 'rect',
  box: { x, y, w: 100, h: 50 },
  style: { color: '#e5484d', width: 3 },
});

/** An item type this build does not know, with extra fields that must survive. */
export const futureItem = (id = 'future1'): EditItem => ({
  id,
  type: 'spotlight',
  box: { x: 1, y: 2, w: 30, h: 40 },
  dim: 0.6,
  extra: { nested: [1, 2, 3] },
});

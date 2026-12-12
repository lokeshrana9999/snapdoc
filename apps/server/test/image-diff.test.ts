import type { EditLayer } from '@snapdoc/contracts';
import { describe, expect, it } from 'vitest';
import { imageChange } from '../src/services/image-diff.js';

const source = { sha256: 'a'.repeat(64), width: 100, height: 50 };
const layer = (items: object[], crop: EditLayer['crop'] = null): EditLayer =>
  ({ schema: 1, source, crop, items }) as EditLayer;
const blur = (id: string, x = 1) => ({ id, type: 'blur', box: { x, y: 1, w: 10, h: 10 } });
const rect = (id: string) => ({ id, type: 'rect', box: { x: 5, y: 5, w: 10, h: 10 } });

describe('imageChange', () => {
  it('is null when nothing would change (key order does not matter)', () => {
    const a = layer([{ type: 'rect', id: 'r', box: { w: 10, h: 10, x: 5, y: 5 } }]);
    expect(imageChange('i.png', a, layer([rect('r')]))).toBeNull();
    expect(imageChange('i.png', null, null)).toBeNull();
    expect(imageChange('i.png', null, layer([]))).toBeNull();
  });

  it('counts items the version adds, removes and changes, by id', () => {
    const change = imageChange('i.png', layer([rect('r'), blur('b1')]), layer([blur('b1', 9), blur('b2')]));
    expect(change).toEqual({
      name: 'i.png',
      before: { rect: 1, blur: 1 },
      after: { blur: 2 },
      added: 1,
      removed: 1,
      changed: 1,
      cropChanged: false,
    });
  });

  it('sees a crop change on its own and a layer that appears or disappears', () => {
    expect(imageChange('i.png', layer([]), layer([], { x: 0, y: 0, w: 10, h: 10 }))?.cropChanged).toBe(true);
    expect(imageChange('i.png', null, layer([blur('b')]))).toMatchObject({ added: 1, removed: 0, after: { blur: 1 } });
    expect(imageChange('i.png', layer([blur('b')]), null)).toMatchObject({ added: 0, removed: 1, before: { blur: 1 } });
  });
});

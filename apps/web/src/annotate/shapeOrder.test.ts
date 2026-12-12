import { describe, expect, it } from 'vitest';
import { planOrder } from './shapeOrder';

const none = new Set<string>();
const made = (...ids: string[]) => new Set(ids);

describe('z-order plan', () => {
  it('a reconcile with the same shapes in the same order (a style edit, a selection) rewrites nothing', () => {
    expect(planOrder(['a', 'b', 'c'], ['a', 'b', 'c'], none)).toBe('keep');
    expect(planOrder([], [], none)).toBe('keep');
  });

  it('appending new shapes keeps the order (new shapes are added on top)', () => {
    expect(planOrder(['a', 'b'], ['a', 'b', 'c'], made('c'))).toBe('keep');
    expect(planOrder([], ['a', 'b'], made('a', 'b'))).toBe('keep');
    expect(planOrder(['a'], ['a', 'b', 'c'], made('b', 'c'))).toBe('keep');
  });

  it('removing shapes keeps the order of the rest', () => {
    expect(planOrder(['a', 'b', 'c'], ['a', 'c'], none)).toBe('keep');
    expect(planOrder(['a', 'b', 'c'], [], none)).toBe('keep');
  });

  it('a removal together with an append keeps the order', () => {
    expect(planOrder(['a', 'b', 'c'], ['a', 'c', 'd'], made('d'))).toBe('keep');
  });

  it('a shape coming back in the middle (undo of a delete) rewrites the order', () => {
    expect(planOrder(['a', 'c'], ['a', 'b', 'c'], made('b'))).toBe('rewrite');
    expect(planOrder(['b', 'c'], ['a', 'b', 'c'], made('a'))).toBe('rewrite');
  });

  it('a reorder rewrites the order', () => {
    expect(planOrder(['a', 'b', 'c'], ['a', 'c', 'b'], none)).toBe('rewrite');
    expect(planOrder(['a', 'b', 'c'], ['c', 'b', 'a'], none)).toBe('rewrite');
  });

  it('a new shape that is not last in the array rewrites the order', () => {
    expect(planOrder(['a', 'b'], ['a', 'x', 'b', 'y'], made('x', 'y'))).toBe('rewrite');
  });
});

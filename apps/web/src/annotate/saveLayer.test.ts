import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditLayer } from '@snapdoc/contracts';
import { createSaver, type SaverState } from './saveLayer';
import { layerOf, rectItem } from './testUtils';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(persist: (l: EditLayer) => Promise<void>) {
  const states: SaverState[] = [];
  const saver = createSaver({ persist, onState: (s) => states.push(s), debounceMs: 600 });
  return { saver, states };
}

describe('saver', () => {
  it('debounces: many schedules in 600 ms write once, with the latest layer', async () => {
    const persist = vi.fn(async (_l: EditLayer) => {});
    const { saver, states } = setup(persist);
    const a = layerOf([rectItem('a')]);
    const b = layerOf([rectItem('a'), rectItem('b')]);
    saver.schedule(a);
    await vi.advanceTimersByTimeAsync(300);
    saver.schedule(b);
    await vi.advanceTimersByTimeAsync(599);
    expect(persist).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenCalledWith(b);
    expect(states.at(-1)).toMatchObject({ status: 'saved', wrote: true });
    expect(states[0]).toMatchObject({ status: 'saving' });
  });

  it('flush writes immediately and resolves true', async () => {
    const persist = vi.fn(async (_l: EditLayer) => {});
    const { saver } = setup(persist);
    saver.schedule(layerOf([rectItem('a')]));
    expect(await saver.flush()).toBe(true);
    expect(persist).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('flush with nothing pending writes nothing', async () => {
    const persist = vi.fn(async (_l: EditLayer) => {});
    const { saver } = setup(persist);
    expect(await saver.flush()).toBe(true);
    expect(persist).not.toHaveBeenCalled();
    expect(saver.getState().wrote).toBe(false);
  });

  it('a failed write reports the error, keeps the layer and a retry succeeds', async () => {
    let fail = true;
    const persist = vi.fn(async (_l: EditLayer) => {
      if (fail) throw new Error('offline');
    });
    const { saver } = setup(persist);
    const layer = layerOf([rectItem('a')]);
    saver.schedule(layer);
    expect(await saver.flush()).toBe(false);
    expect(saver.getState()).toMatchObject({ status: 'error', error: 'offline' });
    fail = false;
    expect(await saver.flush()).toBe(true);
    expect(persist).toHaveBeenLastCalledWith(layer);
    expect(saver.getState()).toMatchObject({ status: 'saved', wrote: true });
  });

  it('a layer scheduled during a write is written after it, never concurrently', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const persist = vi.fn(async (_l: EditLayer) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 1000));
      inFlight--;
    });
    const { saver } = setup(persist);
    saver.schedule(layerOf([rectItem('a')]));
    await vi.advanceTimersByTimeAsync(700); // first write is now in flight
    const second = layerOf([rectItem('b')]);
    saver.schedule(second);
    await vi.advanceTimersByTimeAsync(5000);
    expect(maxInFlight).toBe(1);
    expect(persist).toHaveBeenCalledTimes(2);
    expect(persist).toHaveBeenLastCalledWith(second);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditLayer } from '@snapdoc/contracts';
import { createSaver, enqueueWrite, whenWritesSettled, type SaverState } from './saveLayer';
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

describe('saver: published state', () => {
  it('schedule while already saving publishes nothing: 100 edits are one Saving and one Saved', async () => {
    const persist = vi.fn(async (_l: EditLayer) => {});
    const { saver, states } = setup(persist);
    const heard = vi.fn();
    saver.subscribe(heard);
    for (let i = 0; i < 100; i++) {
      saver.schedule(layerOf([rectItem(`r${i}`)]));
      await vi.advanceTimersByTimeAsync(5); // inside one debounce window
    }
    expect(states).toHaveLength(1);
    expect(states[0]).toMatchObject({ status: 'saving', error: null, wrote: false });
    expect(heard).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(states).toHaveLength(2);
    expect(states[1]).toMatchObject({ status: 'saved', wrote: true });
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('keeps one state object while nothing changed, so getState is stable for useSyncExternalStore', () => {
    const { saver } = setup(async () => {});
    saver.schedule(layerOf([rectItem('a')]));
    const first = saver.getState();
    saver.schedule(layerOf([rectItem('b')]));
    saver.schedule(layerOf([rectItem('c')]));
    expect(saver.getState()).toBe(first);
  });

  it('an error, a retry (saving again) and a success each publish once', async () => {
    let fail = true;
    const persist = vi.fn(async (_l: EditLayer) => {
      if (fail) throw new Error('offline');
    });
    const { saver, states } = setup(persist);
    saver.schedule(layerOf([rectItem('a')]));
    await saver.flush();
    expect(states.map((s) => s.status)).toEqual(['saving', 'error']);
    fail = false;
    expect(await saver.flush()).toBe(true);
    expect(states.map((s) => s.status)).toEqual(['saving', 'error', 'saving', 'saved']);
    expect(states.at(-1)).toMatchObject({ error: null, wrote: true });
  });

  it('a dispose stops publishing and unsubscribe stops one listener', async () => {
    const { saver, states } = setup(async () => {});
    const heard = vi.fn();
    const off = saver.subscribe(heard);
    saver.schedule(layerOf([rectItem('a')]));
    expect(heard).toHaveBeenCalledTimes(1);
    off();
    await saver.flush();
    expect(heard).toHaveBeenCalledTimes(1);
    saver.dispose();
    saver.schedule(layerOf([rectItem('b')]));
    expect(states.map((s) => s.status)).toEqual(['saving', 'saved']);
  });
});

describe('saver: discard and page hide', () => {
  it('dispose drops the pending layer: a discarded edit is never sent', async () => {
    const persist = vi.fn(async (_l: EditLayer) => {});
    const { saver } = setup(persist);
    saver.schedule(layerOf([rectItem('a')]));
    saver.dispose();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await saver.flush()).toBe(true);
    expect(persist).not.toHaveBeenCalled();
  });

  it('flushOnHide sends the pending layer once, with keepalive, and clears it', async () => {
    const persist = vi.fn(async (_l: EditLayer, _o?: { keepalive?: boolean }) => {});
    const { saver } = setup(persist);
    const layer = layerOf([rectItem('a')]);
    saver.schedule(layer);
    saver.flushOnHide();
    expect(persist).toHaveBeenCalledWith(layer, { keepalive: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(saver.getState().status).toBe('saved');
  });

  it('flushOnHide with nothing pending does nothing', () => {
    const persist = vi.fn(async (_l: EditLayer) => {});
    const { saver } = setup(persist);
    saver.flushOnHide();
    expect(persist).not.toHaveBeenCalled();
  });
});

describe('write chain', () => {
  it('serialises writes for one key across callers and lets readers wait for them', async () => {
    const order: string[] = [];
    const slow = (label: string, ms: number) => async () => {
      order.push(`start ${label}`);
      await new Promise((r) => setTimeout(r, ms));
      order.push(`end ${label}`);
    };
    void enqueueWrite('k', slow('a', 100));
    void enqueueWrite('k', slow('b', 10));
    void enqueueWrite('other', slow('x', 5));
    let settled = false;
    void whenWritesSettled('k').then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(50);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(settled).toBe(true);
    expect(order.filter((o) => o.endsWith(' a') || o.endsWith(' b'))).toEqual(['start a', 'end a', 'start b', 'end b']);
  });

  it('a failed write does not block the next one', async () => {
    const failing = enqueueWrite('f', async () => {
      throw new Error('boom');
    });
    const ok = enqueueWrite('f', async () => 'fine');
    await expect(failing).rejects.toThrow('boom');
    await expect(ok).resolves.toBe('fine');
  });
});

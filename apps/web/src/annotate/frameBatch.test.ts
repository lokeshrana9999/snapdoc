import { describe, expect, it, vi } from 'vitest';
import { createFrameBatch, type FrameScheduler } from './frameBatch';

/** A scheduler the test steps by hand: one `frame()` is one animation frame. */
function manualFrames() {
  let next = 1;
  const queue = new Map<number, () => void>();
  const scheduler: FrameScheduler = {
    request(cb) {
      const id = next++;
      queue.set(id, cb);
      return id;
    },
    cancel(id) {
      queue.delete(id);
    },
  };
  return {
    scheduler,
    frame() {
      const callbacks = [...queue.values()];
      queue.clear();
      callbacks.forEach((cb) => cb());
    },
    get scheduled() {
      return queue.size;
    },
  };
}

describe('frame batch', () => {
  it('turns a burst of events into one update per frame, in order', () => {
    const frames = manualFrames();
    const apply = vi.fn();
    const batch = createFrameBatch<number>(apply, frames.scheduler);
    for (let i = 0; i < 120; i++) batch.push(i);
    expect(apply).not.toHaveBeenCalled();
    expect(frames.scheduled).toBe(1); // one frame requested, not 120
    frames.frame();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply.mock.calls[0]![0]).toEqual(Array.from({ length: 120 }, (_, i) => i));
    // The next burst schedules a new frame.
    batch.push(1000);
    batch.push(1001);
    frames.frame();
    expect(apply).toHaveBeenCalledTimes(2);
    expect(apply.mock.calls[1]![0]).toEqual([1000, 1001]);
  });

  it('does nothing for a frame that has nothing pending', () => {
    const frames = manualFrames();
    const apply = vi.fn();
    const batch = createFrameBatch<number>(apply, frames.scheduler);
    batch.flush();
    frames.frame();
    expect(apply).not.toHaveBeenCalled();
  });

  it('flush applies the pending items now and the dropped frame does not apply them again', () => {
    const frames = manualFrames();
    const apply = vi.fn();
    const batch = createFrameBatch<number>(apply, frames.scheduler);
    batch.push(1);
    batch.push(2);
    batch.flush();
    expect(apply).toHaveBeenCalledWith([1, 2]);
    expect(frames.scheduled).toBe(0);
    frames.frame();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(batch.pending).toBe(false);
  });

  it('cancel drops the pending items and no frame runs after it (unmount)', () => {
    const frames = manualFrames();
    const apply = vi.fn();
    const batch = createFrameBatch<number>(apply, frames.scheduler);
    batch.push(1);
    batch.cancel();
    frames.frame();
    expect(apply).not.toHaveBeenCalled();
    // And it still works afterwards.
    batch.push(2);
    frames.frame();
    expect(apply).toHaveBeenCalledWith([2]);
  });

  it('items pushed from inside apply wait for the next frame', () => {
    const frames = manualFrames();
    const seen: number[][] = [];
    const batch = createFrameBatch<number>((items) => {
      seen.push(items);
      if (items[0] === 1) batch.push(2);
    }, frames.scheduler);
    batch.push(1);
    frames.frame();
    expect(seen).toEqual([[1]]);
    frames.frame();
    expect(seen).toEqual([[1], [2]]);
  });
});

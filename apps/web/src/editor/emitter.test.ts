// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmitter } from './emitter';

describe('createEmitter', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    let text = 'a';
    const sink = vi.fn();
    const produce = vi.fn(() => text);
    const emitter = createEmitter({ produce, sink });
    return { emitter, sink, produce, set: (t: string) => (text = t) };
  }

  it('never serialises without an edit', () => {
    const { emitter, sink, produce } = setup();
    emitter.flush();
    vi.advanceTimersByTime(5000);
    expect(produce).not.toHaveBeenCalled();
    expect(sink).not.toHaveBeenCalled();
  });

  it('coalesces a burst into one serialisation after the quiet period', () => {
    const { emitter, sink, produce, set } = setup();
    for (const t of ['h', 'he', 'hel']) {
      set(t);
      emitter.touch();
      vi.advanceTimersByTime(50);
    }
    expect(sink).not.toHaveBeenCalled();
    vi.advanceTimersByTime(150);
    expect(produce).toHaveBeenCalledTimes(1);
    expect(sink).toHaveBeenCalledWith('hel');
  });

  it('flush() sends pending text immediately and only once', () => {
    const { emitter, sink } = setup();
    emitter.touch();
    emitter.flush();
    emitter.flush();
    vi.advanceTimersByTime(1000);
    expect(sink).toHaveBeenCalledTimes(1);
  });

  it('cancel() drops pending work', () => {
    const { emitter, sink } = setup();
    emitter.touch();
    emitter.cancel();
    vi.advanceTimersByTime(1000);
    emitter.flush();
    expect(sink).not.toHaveBeenCalled();
  });

  it('stays dirty when serialising throws, so a later flush retries', () => {
    let fail = true;
    const sink = vi.fn();
    const emitter = createEmitter({
      produce: () => {
        if (fail) throw new Error('boom');
        return 'ok';
      },
      sink,
    });
    emitter.touch();
    expect(() => emitter.flush()).toThrow('boom');
    expect(sink).not.toHaveBeenCalled();
    fail = false;
    emitter.flush();
    expect(sink).toHaveBeenCalledWith('ok');
  });

  it('emits at least every maxWaitMs during continuous typing', () => {
    const { emitter, sink } = setup();
    for (let i = 0; i < 30; i++) {
      emitter.touch();
      vi.advanceTimersByTime(100);
    }
    expect(sink.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

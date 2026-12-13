// @vitest-environment node
/**
 * Streamed deltas are announced to subscribers at most once per scheduled frame (F24 / N10), with
 * an injected scheduler the test fires by hand. `getState()` is always current; terminal states
 * are announced at once and drop a waiting preview announcement.
 */
import type { AiEvent, AiRunRequest } from '@snapdoc/contracts';
import { describe, expect, it } from 'vitest';
import type { AiRunOutcome } from '../../ai';
import type { FrameScheduler } from './frameScheduler';
import { createReviewController, type AiReviewState } from './reviewController';
import { viewOn } from './testing';

const MD = 'Intro paragraph here.\n\nThe quick brown fox jumps over the lazy dog.\n\nOutro paragraph here.\n';

function manualScheduler() {
  const queue = new Map<number, () => void>();
  let next = 0;
  let scheduled = 0;
  const schedule: FrameScheduler = (run) => {
    const id = ++next;
    scheduled++;
    queue.set(id, run);
    return () => {
      queue.delete(id);
    };
  };
  return {
    schedule,
    get pending() {
      return queue.size;
    },
    get scheduled() {
      return scheduled;
    },
    /** One animation frame: runs whatever is waiting. */
    frame() {
      const run = [...queue.values()];
      queue.clear();
      for (const fn of run) fn();
    },
  };
}

function setup(reducedMotion = false) {
  const clock = manualScheduler();
  const calls: { onEvent?(e: AiEvent): void; resolve(o: AiRunOutcome): void; signal: AbortSignal }[] = [];
  const run = (_req: AiRunRequest, opts: { signal: AbortSignal; onEvent?(e: AiEvent): void }) =>
    new Promise<AiRunOutcome>((resolve) => {
      calls.push({ onEvent: opts.onEvent, resolve, signal: opts.signal });
      opts.signal.addEventListener('abort', () => resolve({ type: 'error', code: 'canceled' }), { once: true });
    });
  const controller = createReviewController({ host: { isDestroyed: false, view: viewOn(MD, 'brown fox') }, run,
    refreshStatus: () => {}, schedule: clock.schedule, reducedMotion: () => reducedMotion });
  const seen: AiReviewState[] = [];
  controller.subscribe((s) => seen.push(s));
  return { clock, calls, controller, seen };
}

const delta = (text: string): AiEvent => ({ type: 'delta', text });
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('review controller: delta coalescing', () => {
  it('announces meta but never publishes partial text during reduced motion', async () => {
    const { clock, calls, controller, seen } = setup(true);
    controller.start('rewrite');
    calls[0]?.onEvent?.({ type: 'meta', runId: 'real-run', provider: 'fake' });
    calls[0]?.onEvent?.(delta('partial'));
    expect(clock.pending).toBe(0);
    expect(seen.at(-1)).toMatchObject({ phase: 'running', waiting: false, preview: '' });
    calls[0]?.resolve({ type: 'result', text: 'A final result.', durationMs: 2 });
    await flush();
    expect(seen.at(-1)).toMatchObject({ phase: 'ready', prepared: { previewText: 'A final result.' } });
  });
  it('500 deltas in one frame make one announcement, and getState has every token', () => {
    const { clock, calls, controller, seen } = setup();
    controller.start('rewrite');
    expect(seen).toHaveLength(1); // the running state announces at once
    for (let i = 0; i < 500; i++) calls[0]?.onEvent?.(delta('x'));
    expect(seen).toHaveLength(1);
    expect(clock.scheduled).toBe(1);
    expect(controller.getState()).toMatchObject({ phase: 'running', preview: 'x'.repeat(500) });
    clock.frame();
    expect(seen).toHaveLength(2);
    expect(seen[1]).toMatchObject({ phase: 'running', preview: 'x'.repeat(500) });
  });

  it('announces once per frame while the stream continues', () => {
    const { clock, calls, controller, seen } = setup();
    controller.start('rewrite');
    calls[0]?.onEvent?.(delta('a'));
    calls[0]?.onEvent?.(delta('b'));
    clock.frame();
    calls[0]?.onEvent?.(delta('c'));
    clock.frame();
    clock.frame(); // nothing waiting: no announcement
    expect(seen.map((s) => (s.phase === 'running' ? s.preview : s.phase))).toEqual(['', 'ab', 'abc']);
  });

  it('cancel midway announces idle at once, and the waiting frame announces nothing more', () => {
    const { clock, calls, controller, seen } = setup();
    controller.start('rewrite');
    calls[0]?.onEvent?.(delta('half'));
    expect(clock.pending).toBe(1);
    controller.dismiss();
    expect(clock.pending).toBe(0);
    expect(seen.at(-1)?.phase).toBe('idle');
    const count = seen.length;
    calls[0]?.onEvent?.(delta('late'));
    clock.frame();
    expect(seen).toHaveLength(count);
    expect(controller.getState().phase).toBe('idle');
  });

  it('a result announces ready at once, and the waiting preview frame is dropped', async () => {
    const { clock, calls, controller, seen } = setup();
    controller.start('rewrite');
    calls[0]?.onEvent?.(delta('red fox'));
    calls[0]?.resolve({ type: 'result', text: 'red fox', durationMs: 10, model: 'haiku' });
    await flush();
    expect(controller.getState().phase).toBe('ready');
    expect(clock.pending).toBe(0);
    const count = seen.length;
    clock.frame();
    expect(seen).toHaveLength(count);
    expect(seen.at(-1)?.phase).toBe('ready');
  });

  it('retry starts a clean run: the old waiting frame never announces the old preview', () => {
    const { clock, calls, controller, seen } = setup();
    controller.start('rewrite');
    calls[0]?.onEvent?.(delta('old'));
    controller.start('rewrite');
    clock.frame();
    expect(controller.getState()).toMatchObject({ phase: 'running', preview: '' });
    expect(seen.every((s) => s.phase !== 'running' || s.preview === '')).toBe(true);
    calls[0]?.onEvent?.(delta('stale')); // the retired run
    expect(clock.pending).toBe(0);
  });

  it('dispose drops a waiting announcement', () => {
    const { clock, calls, controller, seen } = setup();
    controller.start('rewrite');
    calls[0]?.onEvent?.(delta('x'));
    controller.dispose();
    const count = seen.length;
    clock.frame();
    expect(seen).toHaveLength(count);
    expect(controller.getState().phase).toBe('idle');
  });

  it('without a browser the default scheduler announces every delta at once (no timers needed)', () => {
    const calls: { onEvent?(e: AiEvent): void }[] = [];
    const run = (_req: AiRunRequest, opts: { signal: AbortSignal; onEvent?(e: AiEvent): void }) => {
      calls.push({ onEvent: opts.onEvent });
      return new Promise<AiRunOutcome>(() => {});
    };
    const controller = createReviewController({ host: { isDestroyed: false, view: viewOn(MD, 'brown fox') }, run, refreshStatus: () => {} });
    const seen: AiReviewState[] = [];
    controller.subscribe((s) => seen.push(s));
    controller.start('rewrite');
    calls[0]?.onEvent?.(delta('a'));
    calls[0]?.onEvent?.(delta('b'));
    expect(seen.map((s) => (s.phase === 'running' ? s.preview : s.phase))).toEqual(['', 'a', 'ab']);
  });
});

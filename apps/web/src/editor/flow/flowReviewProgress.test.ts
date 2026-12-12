// @vitest-environment node
/** F61: the streamed character count reaches subscribers at the scheduler's pace; outcomes do not wait. */
import type { AiEvent, AiRunRequest } from '@snapdoc/contracts';
import { describe, expect, it } from 'vitest';
import type { AiRunOutcome } from '../../ai';
import type { FrameScheduler } from '../ai/frameScheduler';
import { createFlowReviewController, type FlowReviewState } from './flowReviewController';

function setup() {
  const waiting = new Map<number, () => void>();
  let next = 0;
  const schedule: FrameScheduler = (run) => {
    const id = ++next;
    waiting.set(id, run);
    return () => {
      waiting.delete(id);
    };
  };
  const tick = () => {
    const runs = [...waiting.values()];
    waiting.clear();
    for (const run of runs) run();
  };
  const calls: { onEvent?(e: AiEvent): void; resolve(o: AiRunOutcome): void }[] = [];
  const run = (_req: AiRunRequest, opts: { signal: AbortSignal; onEvent?(e: AiEvent): void }) =>
    new Promise<AiRunOutcome>((resolve) => {
      calls.push({ onEvent: opts.onEvent, resolve });
      opts.signal.addEventListener('abort', () => resolve({ type: 'error', code: 'canceled' }), { once: true });
    });
  const controller = createFlowReviewController({ run, schedule });
  const seen: FlowReviewState[] = [];
  controller.subscribe((s) => seen.push(s));
  controller.start({ mode: 'generate', current: null, instruction: 'refund flow' });
  return { calls, controller, seen, tick, waiting };
}

const delta = (text: string): AiEvent => ({ type: 'delta', text });
const count = (s: FlowReviewState | undefined) => (s?.phase === 'running' ? s.preview : s?.phase);

describe('flow review progress', () => {
  it('many deltas make one announcement per slot and the count stays monotonic', () => {
    const { calls, controller, seen, tick } = setup();
    expect(seen).toHaveLength(1);
    for (let i = 0; i < 100; i++) calls[0]?.onEvent?.(delta('abcd'));
    expect(seen).toHaveLength(1);
    expect(count(controller.getState())).toBe(400);
    tick();
    expect(seen).toHaveLength(2);
    calls[0]?.onEvent?.(delta('xy'));
    tick();
    tick();
    expect(seen.map(count)).toEqual([0, 400, 402]);
  });

  it('cancel announces idle at once and no late progress follows', () => {
    const { calls, controller, seen, tick, waiting } = setup();
    calls[0]?.onEvent?.(delta('abc'));
    expect(waiting.size).toBe(1);
    controller.cancel();
    expect(waiting.size).toBe(0);
    expect(seen.at(-1)?.phase).toBe('idle');
    const announced = seen.length;
    calls[0]?.onEvent?.(delta('late'));
    tick();
    expect(seen).toHaveLength(announced);
  });

  it('a failure is announced at once and drops the waiting count', async () => {
    const { calls, controller, seen, tick, waiting } = setup();
    calls[0]?.onEvent?.(delta('abc'));
    calls[0]?.resolve({ type: 'error', code: 'timeout' } as AiRunOutcome);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(controller.getState().phase).toBe('failed');
    expect(waiting.size).toBe(0);
    const announced = seen.length;
    tick();
    expect(seen).toHaveLength(announced);
  });

  it('dispose drops the waiting count', () => {
    const { calls, controller, seen, tick, waiting } = setup();
    calls[0]?.onEvent?.(delta('abc'));
    controller.dispose();
    expect(waiting.size).toBe(0);
    const announced = seen.length;
    tick();
    expect(seen).toHaveLength(announced);
  });
});

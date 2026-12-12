/**
 * When a streamed update may reach React. A scheduler takes a callback and returns its cancel.
 * Controllers take one as a dependency, so tests drive it by hand; without a browser (Node tests)
 * the default runs the callback at once, so plain controller tests need no timers.
 */
export type FrameScheduler = (run: () => void) => () => void;

const NOW: FrameScheduler = (run) => {
  run();
  return () => {};
};

/** At most one run per animation frame (the AI card's streamed preview). */
export const frameScheduler: FrameScheduler =
  typeof requestAnimationFrame === 'function'
    ? (run) => {
        const id = requestAnimationFrame(() => run());
        return () => cancelAnimationFrame(id);
      }
    : NOW;

export interface Coalescer {
  /** Ask for `run` at the scheduler's next slot; asking again while one waits changes nothing. */
  request(): void;
  /** Forget a waiting request (a state that announces itself at once supersedes it). */
  drop(): void;
}

/** Many requests, one run per slot. */
export function createCoalescer(schedule: FrameScheduler, run: () => void): Coalescer {
  let waiting = false;
  let cancel: (() => void) | null = null;
  return {
    request() {
      if (waiting) return;
      waiting = true;
      const cancelRun = schedule(() => {
        waiting = false;
        cancel = null;
        run();
      });
      // A scheduler that ran the callback at once has already announced: nothing is left to cancel.
      if (waiting) cancel = cancelRun;
    },
    drop() {
      if (!waiting) return;
      waiting = false;
      cancel?.();
      cancel = null;
    },
  };
}

/** At most one run per `ms` (a progress counter that does not need 60 updates a second). */
export function intervalScheduler(ms: number): FrameScheduler {
  if (typeof requestAnimationFrame !== 'function') return NOW;
  return (run) => {
    const id = setTimeout(run, ms);
    return () => clearTimeout(id);
  };
}

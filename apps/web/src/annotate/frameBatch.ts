/**
 * Coalesces bursts of input (wheel, pointermove) into one update per animation frame.
 *
 * `push` stores an item and schedules a frame if none is pending; the frame hands every item
 * pushed since the last one to `apply`, in order, so nothing is lost and a consumer that only
 * wants the newest value reads the last element. `flush` runs the pending work now (a gesture
 * ending must not leave its last movement for the next frame) and `cancel` drops it (unmount).
 *
 * The scheduler is injectable so the batching is testable without a browser.
 */
export interface FrameScheduler {
  request(callback: () => void): number;
  cancel(id: number): void;
}

export const browserFrames: FrameScheduler = {
  request: (callback) => requestAnimationFrame(() => callback()),
  cancel: (id) => cancelAnimationFrame(id),
};

export interface FrameBatch<T> {
  push(item: T): void;
  /** Apply what is pending right now (and drop its scheduled frame). No-op when nothing is pending. */
  flush(): void;
  /** Drop what is pending without applying it. */
  cancel(): void;
  readonly pending: boolean;
}

export function createFrameBatch<T>(apply: (items: T[]) => void, frames: FrameScheduler = browserFrames): FrameBatch<T> {
  let items: T[] = [];
  let frame: number | null = null;

  const run = () => {
    frame = null;
    if (items.length === 0) return;
    const batch = items;
    items = [];
    apply(batch);
  };

  return {
    push(item) {
      items.push(item);
      if (frame === null) frame = frames.request(run);
    },
    flush() {
      if (frame !== null) frames.cancel(frame);
      run();
    },
    cancel() {
      if (frame !== null) frames.cancel(frame);
      frame = null;
      items = [];
    },
    get pending() {
      return items.length > 0;
    },
  };
}

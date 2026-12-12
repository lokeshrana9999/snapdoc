/**
 * Perf counters for `npm run test:perf`, on only when the page is opened with `?perf` in its
 * query (eg `/?perf#/doc/x`). Off, every call is one boolean check and nothing is recorded.
 *
 * The suite reads `window.__snapdocPerf`: `counts` (renders per component, transactions, calls of
 * the hot functions), `reset()` between scenarios, and the input and frame probes below.
 */

export const PERF = typeof location !== 'undefined' && /[?&]perf(?:[=&]|$)/.test(location.search);

const counts: Record<string, number> = {};

/** Count one occurrence of `name` (no-op unless `?perf`). */
export function perfCount(name: string): void {
  if (PERF) counts[name] = (counts[name] ?? 0) + 1;
}

/**
 * Count a render of component `name`. Call it at the top of the component body. In a production
 * build (no StrictMode double render) one call is one render; a commit-free render still counts,
 * because it is still work.
 */
export function perfRender(name: string): void {
  if (PERF) counts[`render:${name}`] = (counts[`render:${name}`] ?? 0) + 1;
}

interface PerfApi {
  counts: Record<string, number>;
  reset(): void;
  /** Input latency probe: ms from each keydown's timestamp to the frame after it was handled. */
  keys: number[];
  /** Frame probe: start recording rAF deltas, stop returns them (ms). */
  framesStart(): void;
  framesStop(): number[];
}

if (PERF && typeof window !== 'undefined') {
  const keys: number[] = [];
  let frames: number[] = [];
  let frameLoop = 0;
  // Keydown to the next frame: the handler runs, then the frame paints, then this timeout fires.
  window.addEventListener(
    'keydown',
    (event) => {
      const start = event.timeStamp;
      requestAnimationFrame(() => setTimeout(() => keys.push(performance.now() - start), 0));
    },
    { capture: true },
  );
  const api: PerfApi = {
    counts,
    keys,
    reset() {
      for (const key of Object.keys(counts)) delete counts[key];
      keys.length = 0;
    },
    framesStart() {
      frames = [];
      let last = performance.now();
      const tick = (now: number) => {
        frames.push(now - last);
        last = now;
        frameLoop = requestAnimationFrame(tick);
      };
      cancelAnimationFrame(frameLoop);
      frameLoop = requestAnimationFrame((now) => {
        last = now;
        frameLoop = requestAnimationFrame(tick);
      });
    },
    framesStop() {
      cancelAnimationFrame(frameLoop);
      return frames.slice();
    },
  };
  (window as unknown as { __snapdocPerf: PerfApi }).__snapdocPerf = api;
}

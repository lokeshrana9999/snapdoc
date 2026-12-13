/**
 * Perf counters for `npm run test:perf`, on only when the page is opened with `?perf` in its
 * query (eg `/?perf#/doc/x`). Off, every call is one boolean check and nothing is recorded.
 *
 * The suite reads `window.__snapdocPerf`: `counts` (renders per component, transactions, calls of
 * the hot functions), `reset()` between scenarios, and the input and frame probes below.
 */

export const PERF = typeof location !== 'undefined' && /[?&]perf(?:[=&]|$)/.test(location.search);

const counts: Record<string, number> = {};
const samples: Record<string, number[]> = {};
let frameIndex = 0;

/** Record one duration sample (ms) under `name` (no-op unless `?perf`). */
export function perfTime(name: string, ms: number): void {
  if (PERF) (samples[name] ??= []).push(ms);
}

/** `performance.now()` when `?perf`, else 0 (so timing costs nothing in normal use). */
export function perfNow(): number {
  return PERF ? performance.now() : 0;
}

/** Record the rAF index at which a layout effect observed a commit. */
export function perfCommit(name: string): void {
  if (PERF) perfTime(name, frameIndex);
}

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
  /** Duration samples recorded with `perfTime`. */
  samples: Record<string, number[]>;
  /**
   * Main-thread time per key from the Event Timing API: for each keydown, the span from the first
   * event handler's start to the last one's end over the events of that key's task (keydown,
   * keypress, beforeinput, input). Only events whose duration reaches the API's 16 ms floor are
   * reported, so `mainKeysSeen` says how many keys this covers.
   */
  main: number[];
  mainKeysSeen(): number;
  /** Long animation frames (over 50 ms): duration and the scripts that ran in them. */
  loaf: Array<{ duration: number; blocking: number; scripts: Array<{ invoker: string; source: string; duration: number }> }>;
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
  // Event Timing: group the entries of one key's task by their shared start time (the keydown's
  // timeStamp), then take first processingStart to last processingEnd.
  const main: number[] = [];
  const keyTasks = new Map<number, { start: number; end: number }>();
  let keyTaskTimer = 0;
  const flushKeyTasks = () => {
    keyTaskTimer = 0;
    for (const span of keyTasks.values()) main.push(span.end - span.start);
    keyTasks.clear();
  };
  const KEY_TASK_EVENTS = new Set(['keydown', 'keypress', 'beforeinput', 'input']);
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceEventTiming[]) {
        if (!KEY_TASK_EVENTS.has(entry.name)) continue;
        const span = keyTasks.get(entry.startTime);
        if (span) {
          span.start = Math.min(span.start, entry.processingStart);
          span.end = Math.max(span.end, entry.processingEnd);
        } else if (entry.name === 'keydown') {
          keyTasks.set(entry.startTime, { start: entry.processingStart, end: entry.processingEnd });
        }
      }
      if (!keyTaskTimer) keyTaskTimer = window.setTimeout(flushKeyTasks, 0);
    }).observe({ type: 'event', durationThreshold: 16, buffered: false } as PerformanceObserverInit);
  } catch {
    // no Event Timing in this browser: `main` stays empty
  }
  const loaf: PerfApi['loaf'] = [];
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as unknown as Array<{ duration: number; blockingDuration: number; scripts: Array<{ invoker: string; sourceURL: string; sourceFunctionName: string; duration: number }> }>) {
        loaf.push({
          duration: Math.round(entry.duration),
          blocking: Math.round(entry.blockingDuration),
          scripts: entry.scripts.map((sc) => ({ invoker: sc.invoker, source: `${sc.sourceFunctionName || '?'} @ ${sc.sourceURL.split('/').pop()}`, duration: Math.round(sc.duration) })),
        });
      }
    }).observe({ type: 'long-animation-frame', buffered: false });
  } catch {
    // no LoAF in this browser
  }
  const api: PerfApi = {
    counts,
    keys,
    samples,
    main,
    mainKeysSeen: () => main.length,
    loaf,
    reset() {
      for (const key of Object.keys(counts)) delete counts[key];
      for (const key of Object.keys(samples)) delete samples[key];
      keys.length = 0;
      flushKeyTasks();
      main.length = 0;
      loaf.length = 0;
    },
    framesStart() {
      frames = [];
      let last = performance.now();
      const tick = (now: number) => {
        frameIndex++;
        frames.push(now - last);
        last = now;
        frameLoop = requestAnimationFrame(tick);
      };
      cancelAnimationFrame(frameLoop);
      frameLoop = requestAnimationFrame((now) => {
        frameIndex++;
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

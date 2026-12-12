import { randomUUID } from 'node:crypto';
import { monitorEventLoopDelay } from 'node:perf_hooks';

type IntervalHistogram = ReturnType<typeof monitorEventLoopDelay>;
import type { Clock, Ids, LagMonitor, LagStats, Timers } from '../ports.js';

export const systemClock: Clock = { now: () => new Date() };
export const cryptoIds: Ids = { uuid: randomUUID };
/** Unref'd: a waiting auto-version never keeps the process alive (shutdown flushes them). */
export const systemTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms).unref(),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

const ms = (ns: number) => Math.round((Number.isFinite(ns) ? ns : 0) / 1e4) / 100;
const stats = (h: IntervalHistogram): LagStats => ({ p50: ms(h.percentile(50)), p99: ms(h.percentile(99)), max: ms(h.max) });

/**
 * Event-loop delay from perf_hooks, sampled every 10 ms. Two histograms: a window that each
 * sample() reads and resets, and a since-mark one for whole-run percentiles.
 * Values include the OS timer tick (15.6 ms on Windows): an idle process reads about that much.
 */
export function nodeLagMonitor(): LagMonitor & { stop(): void } {
  const window = monitorEventLoopDelay({ resolution: 10 });
  const run = monitorEventLoopDelay({ resolution: 10 });
  window.enable();
  run.enable();
  return {
    sample() {
      const out = stats(window);
      window.reset();
      return out;
    },
    sinceMark: () => stats(run),
    mark() {
      run.reset();
    },
    stop() {
      window.disable();
      run.disable();
    },
  };
}

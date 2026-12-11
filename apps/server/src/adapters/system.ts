import { randomUUID } from 'node:crypto';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { Clock, Ids, LagMonitor } from '../ports.js';

export const systemClock: Clock = { now: () => new Date() };
export const cryptoIds: Ids = { uuid: randomUUID };

/** Event-loop delay from perf_hooks, sampled every 10 ms; each sample() reads and resets the window. */
export function nodeLagMonitor(): LagMonitor & { stop(): void } {
  const histogram = monitorEventLoopDelay({ resolution: 10 });
  histogram.enable();
  const ms = (ns: number) => Math.round((Number.isFinite(ns) ? ns : 0) / 1e4) / 100;
  return {
    sample() {
      const out = { p50: ms(histogram.percentile(50)), p99: ms(histogram.percentile(99)), max: ms(histogram.max) };
      histogram.reset();
      return out;
    },
    stop() {
      histogram.disable();
    },
  };
}

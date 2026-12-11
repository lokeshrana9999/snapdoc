/**
 * Admission control for AI runs: `running` at once, `queued` waiting, anything beyond that (or
 * waiting longer than `maxWaitMs`) is rejected with DomainError('busy'). A waiter whose signal
 * aborts leaves the queue before it can run. A slot is handed straight to the oldest waiter on release.
 */
import { AiError } from '../ports.js';
import { DomainError } from './errors.js';

export interface AiLimiterOptions {
  /** Runs at once. Default 2. */
  running?: number;
  /** Runs waiting for a slot. Default 2. */
  queued?: number;
  /** Longest wait for a slot. Default 20 s. */
  maxWaitMs?: number;
}

interface Waiter {
  grant(): void;
  fail(error: Error): void;
}

export class AiLimiter {
  private readonly capacity: number;
  private readonly maxQueued: number;
  private readonly maxWaitMs: number;
  private active = 0;
  private readonly waiting: Waiter[] = [];

  constructor({ running = 2, queued = 2, maxWaitMs = 20_000 }: AiLimiterOptions = {}) {
    this.capacity = Math.max(1, Math.floor(running));
    this.maxQueued = Math.max(0, Math.floor(queued));
    this.maxWaitMs = maxWaitMs;
  }

  get stats(): { running: number; queued: number } {
    return { running: this.active, queued: this.waiting.length };
  }

  /**
   * Resolve with a release function once a slot is free. Rejects with AiError('canceled') when the
   * signal aborts first, DomainError('busy') when the queue is full or the wait passes maxWaitMs.
   * The release function is idempotent.
   */
  acquire(signal: AbortSignal): Promise<() => void> {
    if (signal.aborted) return Promise.reject(new AiError('canceled'));
    if (this.active < this.capacity) {
      this.active += 1;
      return Promise.resolve(this.releaser());
    }
    if (this.waiting.length >= this.maxQueued) {
      return Promise.reject(new DomainError('busy', 'AI is busy. Try again in a moment.'));
    }
    return new Promise<() => void>((resolve, reject) => {
      const cleanup = (): void => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      };
      const leave = (): void => {
        const at = this.waiting.indexOf(waiter);
        if (at >= 0) this.waiting.splice(at, 1);
      };
      const waiter: Waiter = {
        grant: () => {
          cleanup();
          resolve(this.releaser());
        },
        fail: (error) => {
          cleanup();
          reject(error);
        },
      };
      const onAbort = (): void => {
        leave();
        waiter.fail(new AiError('canceled'));
      };
      const timer = setTimeout(() => {
        leave();
        waiter.fail(new DomainError('busy', 'AI is busy. Try again in a moment.'));
      }, this.maxWaitMs);
      timer.unref?.();
      signal.addEventListener('abort', onAbort, { once: true });
      this.waiting.push(waiter);
    });
  }

  private releaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiting.shift();
      if (next) next.grant(); // the slot moves to the waiter: `active` is unchanged
      else this.active -= 1;
    };
  }
}

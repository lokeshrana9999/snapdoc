import { describe, expect, it } from 'vitest';
import { AiError } from '../src/ports.js';
import { AiLimiter } from '../src/services/ai-limiter.js';
import { DomainError } from '../src/services/errors.js';

const live = (): AbortSignal => new AbortController().signal;

/** Settled state of a promise without awaiting it for long. */
async function settle<T>(p: Promise<T>): Promise<'pending' | 'resolved' | 'rejected'> {
  let state: 'pending' | 'resolved' | 'rejected' = 'pending';
  p.then(() => { state = 'resolved'; }, () => { state = 'rejected'; });
  await new Promise((resolve) => setTimeout(resolve, 5));
  return state;
}

describe('AiLimiter', () => {
  it('runs two at once, queues two, and answers busy to the fifth', async () => {
    const limiter = new AiLimiter({ maxWaitMs: 5_000 });
    const a = await limiter.acquire(live());
    const b = await limiter.acquire(live());
    expect(limiter.stats).toEqual({ running: 2, queued: 0 });

    const c = limiter.acquire(live());
    const d = limiter.acquire(live());
    expect(limiter.stats).toEqual({ running: 2, queued: 2 });
    expect(await settle(c)).toBe('pending');

    const e = limiter.acquire(live());
    await expect(e).rejects.toMatchObject({ code: 'busy' });
    await expect(e).rejects.toBeInstanceOf(DomainError);
    expect(limiter.stats).toEqual({ running: 2, queued: 2 });

    a();
    const releaseC = await c; // first in, first out
    expect(limiter.stats).toEqual({ running: 2, queued: 1 });
    expect(await settle(d)).toBe('pending');
    b();
    const releaseD = await d;
    releaseC();
    releaseD();
    expect(limiter.stats).toEqual({ running: 0, queued: 0 });
  });

  it('removes a waiter whose signal aborts, before it can run, and frees its place', async () => {
    const limiter = new AiLimiter({ running: 1, queued: 1, maxWaitMs: 5_000 });
    const first = await limiter.acquire(live());
    const abort = new AbortController();
    const waiting = limiter.acquire(abort.signal);
    expect(limiter.stats.queued).toBe(1);
    await expect(limiter.acquire(live())).rejects.toMatchObject({ code: 'busy' });

    abort.abort();
    const error = await waiting.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AiError);
    expect((error as AiError).code).toBe('canceled');
    expect(limiter.stats).toEqual({ running: 1, queued: 0 });

    // The queue place is free again, and releasing hands the slot to the live waiter, not the aborted one.
    const next = limiter.acquire(live());
    first();
    const releaseNext = await next;
    expect(limiter.stats).toEqual({ running: 1, queued: 0 });
    releaseNext();
    expect(limiter.stats).toEqual({ running: 0, queued: 0 });
  });

  it('rejects an already-aborted signal without taking a slot', async () => {
    const limiter = new AiLimiter();
    const abort = new AbortController();
    abort.abort();
    await expect(limiter.acquire(abort.signal)).rejects.toMatchObject({ code: 'canceled' });
    expect(limiter.stats).toEqual({ running: 0, queued: 0 });
  });

  it('answers busy when the wait passes maxWaitMs, and leaves the queue', async () => {
    const limiter = new AiLimiter({ running: 1, queued: 2, maxWaitMs: 30 });
    const held = await limiter.acquire(live());
    const started = Date.now();
    await expect(limiter.acquire(live())).rejects.toMatchObject({ code: 'busy' });
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
    expect(limiter.stats).toEqual({ running: 1, queued: 0 });
    held();
    expect(limiter.stats).toEqual({ running: 0, queued: 0 });
  });

  it('does not time out a waiter that got its slot in time', async () => {
    const limiter = new AiLimiter({ running: 1, queued: 1, maxWaitMs: 40 });
    const first = await limiter.acquire(live());
    const second = limiter.acquire(live());
    first();
    const release = await second;
    await new Promise((resolve) => setTimeout(resolve, 70));
    expect(limiter.stats).toEqual({ running: 1, queued: 0 });
    release();
  });

  it('makes release idempotent: a second call never frees someone else\'s slot', async () => {
    const limiter = new AiLimiter({ running: 1, queued: 1, maxWaitMs: 5_000 });
    const first = await limiter.acquire(live());
    const second = limiter.acquire(live());
    first();
    first();
    first();
    const releaseSecond = await second;
    expect(limiter.stats).toEqual({ running: 1, queued: 0 });
    releaseSecond();
    releaseSecond();
    expect(limiter.stats).toEqual({ running: 0, queued: 0 });
    // Capacity is still exactly one: a double release did not mint a second slot.
    const third = await limiter.acquire(live());
    const fourth = limiter.acquire(live());
    expect(limiter.stats).toEqual({ running: 1, queued: 1 });
    expect(await settle(fourth)).toBe('pending');
    third();
    (await fourth)();
    expect(limiter.stats).toEqual({ running: 0, queued: 0 });
  });

  it('honours custom capacity', async () => {
    const limiter = new AiLimiter({ running: 3, queued: 0 });
    const held = await Promise.all([limiter.acquire(live()), limiter.acquire(live()), limiter.acquire(live())]);
    await expect(limiter.acquire(live())).rejects.toMatchObject({ code: 'busy' });
    for (const release of held) release();
    expect(limiter.stats.running).toBe(0);
  });
});

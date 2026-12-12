import { describe, expect, it } from 'vitest';
import { createJobEvents, parseJobEvent, REOPEN_DELAY_MS, type EventSourceLike } from './events';
import { job } from './testUtils';

class FakeEventSource implements EventSourceLike {
  static instances: FakeEventSource[] = [];
  readyState = 1;
  closed = false;
  private listeners = new Map<string, ((e: { data: unknown }) => void)[]>();
  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, fn: (e: { data: unknown }) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  close(): void {
    this.closed = true;
    this.readyState = 2;
  }
  emit(type: string, data?: unknown): void {
    for (const fn of this.listeners.get(type) ?? []) fn({ data });
  }
}

function setup() {
  FakeEventSource.instances = [];
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
  const events = createJobEvents({
    EventSource: FakeEventSource,
    setTimeout: (fn, ms) => {
      const t = { fn, ms, cleared: false };
      timers.push(t);
      return t;
    },
    clearTimeout: (h) => {
      (h as { cleared: boolean }).cleared = true;
    },
  });
  return { events, timers, sources: FakeEventSource.instances };
}

const msg = (j = job()) => JSON.stringify({ type: 'job', job: j });

describe('shared job event stream', () => {
  it('opens nothing until someone subscribes, then one source for many subscribers', () => {
    const { events, sources } = setup();
    expect(sources).toHaveLength(0);
    const a: string[] = [];
    const b: string[] = [];
    events.subscribe((j) => a.push(j.id));
    events.subscribe((j) => b.push(j.id));
    expect(sources).toHaveLength(1);
    expect(sources[0]?.url).toBe('/api/events');
    sources[0]?.emit('job', msg(job({ id: 'x' })));
    expect(a).toEqual(['x']);
    expect(b).toEqual(['x']);
  });

  it('closes after the last unsubscribe, reopens on the next subscribe', () => {
    const { events, sources } = setup();
    const off1 = events.subscribe(() => undefined);
    const off2 = events.subscribe(() => undefined);
    off1();
    expect(sources[0]?.closed).toBe(false);
    off2();
    expect(sources[0]?.closed).toBe(true);
    off2(); // unsubscribing twice is harmless
    events.subscribe(() => undefined);
    expect(sources).toHaveLength(2);
    expect(sources[1]?.closed).toBe(false);
  });

  it('ignores malformed and non-job data', () => {
    const { events, sources } = setup();
    const got: string[] = [];
    events.subscribe((j) => got.push(j.id));
    const es = sources[0];
    es?.emit('job', 'not json');
    es?.emit('job', JSON.stringify({ type: 'job', job: { id: 'x' } }));
    es?.emit('job', JSON.stringify({ type: 'other', job: job() }));
    es?.emit('job', undefined);
    es?.emit('job', msg(job({ id: 'ok' })));
    expect(got).toEqual(['ok']);
  });

  it('parseJobEvent returns the job or null', () => {
    expect(parseJobEvent(msg(job({ id: 'p' })))?.id).toBe('p');
    expect(parseJobEvent('{')).toBeNull();
  });

  it('reopens after the browser gives up, but only while subscribed', () => {
    const { events, timers, sources } = setup();
    const off = events.subscribe(() => undefined);
    // a transient error: the browser keeps the connection and retries by itself
    sources[0]?.emit('error');
    expect(timers).toHaveLength(0);
    // permanent: readyState CLOSED
    if (sources[0]) sources[0].readyState = 2;
    sources[0]?.emit('error');
    expect(timers).toHaveLength(1);
    expect(timers[0]?.ms).toBe(REOPEN_DELAY_MS);
    timers[0]?.fn();
    expect(sources).toHaveLength(2);
    // gives up again, then the last subscriber leaves before the delay ends
    if (sources[1]) sources[1].readyState = 2;
    sources[1]?.emit('error');
    off();
    expect(timers[1]?.cleared).toBe(true);
    timers[1]?.fn();
    expect(sources).toHaveLength(2);
  });

  describe('closing with a delay (a document switch unsubscribes and resubscribes)', () => {
    function delayed() {
      FakeEventSource.instances = [];
      const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
      const events = createJobEvents({
        EventSource: FakeEventSource,
        closeDelayMs: 2000,
        setTimeout: (fn, ms) => {
          const t = { fn, ms, cleared: false };
          timers.push(t);
          return t;
        },
        clearTimeout: (h) => {
          (h as { cleared: boolean }).cleared = true;
        },
      });
      return { events, timers, sources: FakeEventSource.instances };
    }

    it('keeps the connection when a subscriber comes back before the delay ends', () => {
      const { events, timers, sources } = delayed();
      const off = events.subscribe(() => undefined);
      off(); // the document switch: the open document is briefly null
      expect(sources[0]?.closed).toBe(false);
      expect(timers).toHaveLength(1);
      expect(timers[0]?.ms).toBe(2000);
      const got: string[] = [];
      events.subscribe((j) => got.push(j.id)); // the next document is ready
      expect(timers[0]?.cleared).toBe(true);
      timers[0]?.fn(); // a stale timer firing does nothing while someone listens
      expect(sources).toHaveLength(1);
      expect(sources[0]?.closed).toBe(false);
      sources[0]?.emit('job', msg(job({ id: 'z' })));
      expect(got).toEqual(['z']);
    });

    it('closes once the delay ends with nobody subscribed, and reopens on the next subscribe', () => {
      const { events, timers, sources } = delayed();
      const off = events.subscribe(() => undefined);
      off();
      timers[0]?.fn();
      expect(sources[0]?.closed).toBe(true);
      events.subscribe(() => undefined);
      expect(sources).toHaveLength(2);
    });
  });

  it('does nothing when there is no EventSource (not a browser)', () => {
    const events = createJobEvents();
    const off = events.subscribe(() => undefined);
    expect(events.size).toBe(1);
    off();
    expect(events.size).toBe(0);
  });
});

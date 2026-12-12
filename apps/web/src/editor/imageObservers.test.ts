// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  createNearObserver,
  createPlacementObserver,
  FOLD_AT,
  placementFor,
  type IntersectionCtor,
  type NotePlacement,
  type PlacementHost,
  type SizeEntry,
} from './imageObservers';

describe('placementFor', () => {
  it('needs the gap, the note and the margin to the right of the capture, and a window wider than the fold', () => {
    expect(placementFor({ innerWidth: 1400, boxRight: 1000, scrollerRight: 1224 })).toBe('side'); // 30 + 182 + 12 = 224
    expect(placementFor({ innerWidth: 1400, boxRight: 1000, scrollerRight: 1223 })).toBe('below');
    expect(placementFor({ innerWidth: FOLD_AT, boxRight: 0, scrollerRight: 5000 })).toBe('below');
    expect(placementFor({ innerWidth: FOLD_AT + 1, boxRight: 0, scrollerRight: 5000 })).toBe('side');
  });
});

/** A host with fake layout: every read is logged, so the order of reads and writes can be asserted. */
function setup(initial: { innerWidth?: number; scrollerRight?: number } = {}) {
  const log: string[] = [];
  const state = { innerWidth: initial.innerWidth ?? 1400, scrollerRight: initial.scrollerRight ?? 1300 };
  const boxes = new Map<object, { right: number; width: number }>();
  const observers: { observed: Set<Element>; disconnected: boolean; callback(entries: SizeEntry[]): void }[] = [];
  const frames: (() => void)[] = [];
  const microtasks: (() => void)[] = [];
  const host: PlacementHost = {
    innerWidth: () => {
      log.push('read:innerWidth');
      return state.innerWidth;
    },
    scrollerRight: (scroller) => {
      log.push('read:scroller');
      return scroller ? state.scrollerRight : state.innerWidth;
    },
    boxOf: (el) => {
      log.push(`read:box:${(el as unknown as { id: string }).id}`);
      return boxes.get(el) ?? { right: 1000, width: 760 };
    },
    createObserver: (callback) => {
      const o = { observed: new Set<Element>(), disconnected: false, callback };
      observers.push(o);
      return {
        observe: (el) => void o.observed.add(el),
        unobserve: (el) => void o.observed.delete(el),
        disconnect: () => {
          o.disconnected = true;
          o.observed.clear();
        },
      };
    },
    nextFrame: (fn) => {
      frames.push(fn);
      return () => {
        const i = frames.indexOf(fn);
        if (i >= 0) frames.splice(i, 1);
      };
    },
    microtask: (fn) => void microtasks.push(fn),
  };
  const el = (id: string) => ({ id }) as unknown as HTMLElement;
  const runMicrotasks = () => microtasks.splice(0).forEach((fn) => fn());
  const runFrames = () => frames.splice(0).forEach((fn) => fn());
  return { host, log, state, boxes, observers, frames, el, runMicrotasks, runFrames };
}

describe('shared note placement observer', () => {
  it('100 images share one resize observer and one scroller measurement', () => {
    const t = setup();
    const placement = createPlacementObserver(t.host);
    const scroller = t.el('scroller');
    const applied = new Map<string, NotePlacement[]>();
    for (let i = 0; i < 100; i++) {
      const image = t.el(`img${i}`);
      placement.observe(image, scroller, (p) => applied.set(`img${i}`, [...(applied.get(`img${i}`) ?? []), p]));
    }
    expect(t.observers).toHaveLength(1);
    expect(t.observers[0]?.observed.size).toBe(101); // 100 images + the scroller once
    expect(placement.size).toBe(100);
    // Nothing is measured until the task ends; then once, for all of them.
    expect(t.log).toEqual([]);
    t.runMicrotasks();
    expect(t.log.filter((l) => l === 'read:scroller')).toHaveLength(1);
    expect(t.log.filter((l) => l.startsWith('read:box'))).toHaveLength(100);
    expect(t.log.filter((l) => l === 'read:innerWidth')).toHaveLength(1);
    // Every read comes before the first write.
    const firstWriteSeen = [...applied.values()].every((v) => v.length === 1 && v[0] === 'side');
    expect(firstWriteSeen).toBe(true);
    expect(applied.size).toBe(100);
  });

  it('reads everything before writing anything (no layout forced between images)', () => {
    const t = setup();
    const placement = createPlacementObserver(t.host);
    const writes: string[] = [];
    placement.observe(t.el('a'), null, () => writes.push(`write:a after ${t.log.length} reads`));
    placement.observe(t.el('b'), null, () => writes.push(`write:b after ${t.log.length} reads`));
    t.runMicrotasks();
    // innerWidth, then (box + scroller) for the first image, box for the second (same scroller: once).
    expect(t.log).toEqual(['read:innerWidth', 'read:box:a', 'read:scroller', 'read:box:b']);
    expect(writes).toEqual(['write:a after 4 reads', 'write:b after 4 reads']);
  });

  it('measures nothing while the window is narrow enough that notes always fold beneath', () => {
    const t = setup({ innerWidth: FOLD_AT });
    const placement = createPlacementObserver(t.host);
    const applied: NotePlacement[] = [];
    placement.observe(t.el('a'), t.el('s'), (p) => applied.push(p));
    t.runMicrotasks();
    expect(applied).toEqual(['below']);
    expect(t.log).toEqual(['read:innerWidth']);
  });

  it('a scroller resize re-measures the images on it, in one frame, and writes only what changed', () => {
    const t = setup();
    const placement = createPlacementObserver(t.host);
    const scroller = t.el('s');
    const first: NotePlacement[] = [];
    const second: NotePlacement[] = [];
    const a = t.el('a');
    const b = t.el('b');
    t.boxes.set(a, { right: 1000, width: 760 });
    t.boxes.set(b, { right: 1100, width: 860 }); // wider: less room
    placement.observe(a, scroller, (p) => first.push(p));
    placement.observe(b, scroller, (p) => second.push(p));
    t.runMicrotasks();
    expect(first).toEqual(['side']); // 1300 - 1000 = 300 >= 224
    expect(second).toEqual(['below']); // 1300 - 1100 = 200
    t.log.length = 0;

    // The first notification for the scroller seeds its width; the images did not change: nothing is written.
    t.observers[0]?.callback([{ target: scroller, width: 1300 }]);
    t.runFrames();
    expect(first).toEqual(['side']);
    expect(second).toEqual(['below']);
    t.log.length = 0;

    t.state.scrollerRight = 1000;
    t.observers[0]?.callback([{ target: scroller, width: 1000 }]);
    expect(t.frames).toHaveLength(1);
    t.observers[0]?.callback([{ target: scroller, width: 990 }]); // a second notification: still one frame
    expect(t.frames).toHaveLength(1);
    t.runFrames();
    expect(t.log.filter((l) => l === 'read:scroller')).toHaveLength(1);
    expect(first).toEqual(['side', 'below']);
    expect(second).toEqual(['below']); // unchanged: not written again
  });

  it('ignores a height-only change of an image (the note moving beneath it)', () => {
    const t = setup();
    const placement = createPlacementObserver(t.host);
    const a = t.el('a');
    t.boxes.set(a, { right: 1000, width: 760 });
    placement.observe(a, null, () => undefined);
    t.runMicrotasks();
    t.log.length = 0;
    t.observers[0]?.callback([{ target: a, width: 760 }]);
    expect(t.frames).toHaveLength(0);
    t.observers[0]?.callback([{ target: a, width: 700 }]);
    expect(t.frames).toHaveLength(1);
  });

  it('stops observing when the last image leaves, and the scroller when its last image leaves', () => {
    const t = setup();
    const placement = createPlacementObserver(t.host);
    const scroller = t.el('s');
    const a = t.el('a');
    const b = t.el('b');
    const stopA = placement.observe(a, scroller, () => undefined);
    const stopB = placement.observe(b, scroller, () => undefined);
    stopA();
    stopA(); // twice is harmless
    expect(t.observers[0]?.observed.has(scroller)).toBe(true);
    expect(placement.size).toBe(1);
    stopB();
    expect(t.observers[0]?.disconnected).toBe(true);
    expect(placement.size).toBe(0);
    // A new image starts a new observer.
    placement.observe(t.el('c'), scroller, () => undefined);
    expect(t.observers).toHaveLength(2);
  });
});

describe('shared proximity observer', () => {
  class FakeIO {
    static instances: FakeIO[] = [];
    observed = new Set<Element>();
    disconnected = false;
    constructor(
      readonly callback: (entries: { target: Element; isIntersecting: boolean }[]) => void,
      readonly options: { root: Element | null; rootMargin: string },
    ) {
      FakeIO.instances.push(this);
    }
    observe(el: Element) {
      this.observed.add(el);
    }
    unobserve(el: Element) {
      this.observed.delete(el);
    }
    disconnect() {
      this.disconnected = true;
    }
  }
  const make = () => {
    FakeIO.instances = [];
    return createNearObserver(FakeIO as unknown as IntersectionCtor);
  };
  const el = (id: string) => ({ id }) as unknown as Element;

  it('uses one IntersectionObserver per scroller, with the margin', () => {
    const near = make();
    const scrollerA = el('A');
    const scrollerB = el('B');
    for (let i = 0; i < 50; i++) near.observe(el(`a${i}`), scrollerA, () => undefined);
    near.observe(el('b0'), scrollerB, () => undefined);
    expect(FakeIO.instances).toHaveLength(2);
    expect(FakeIO.instances[0]?.options.root).toBe(scrollerA);
    expect(FakeIO.instances[0]?.options.rootMargin).toBe('1500px 0px');
    expect(FakeIO.instances[0]?.observed.size).toBe(50);
  });

  it('reports an image once, when it first gets near, and stops watching it', () => {
    const near = make();
    const root = el('root');
    const a = el('a');
    const b = el('b');
    const hits: string[] = [];
    near.observe(a, root, () => hits.push('a'));
    near.observe(b, root, () => hits.push('b'));
    const io = FakeIO.instances[0]!;
    io.callback([{ target: a, isIntersecting: false }]);
    expect(hits).toEqual([]);
    io.callback([{ target: a, isIntersecting: true }]);
    io.callback([{ target: a, isIntersecting: true }]);
    expect(hits).toEqual(['a']);
    expect(io.observed.has(a)).toBe(false);
    expect(io.observed.has(b)).toBe(true);
  });

  it('a stopped image is never reported, and the observer goes with the last image', () => {
    const near = make();
    const root = el('root');
    const a = el('a');
    const hits: string[] = [];
    const stop = near.observe(a, root, () => hits.push('a'));
    const io = FakeIO.instances[0]!;
    stop();
    io.callback([{ target: a, isIntersecting: true }]);
    expect(hits).toEqual([]);
    expect(io.disconnected).toBe(true);
    near.observe(el('c'), root, () => undefined);
    expect(FakeIO.instances).toHaveLength(2);
  });

  it('without an IntersectionObserver every image counts as near at once', () => {
    const near = createNearObserver(undefined);
    let hit = 0;
    near.observe(el('a'), null, () => hit++);
    expect(hit).toBe(1);
  });
});

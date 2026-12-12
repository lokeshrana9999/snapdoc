/**
 * Shared observers for the screenshots of one editor, so a document with 100 images has one
 * ResizeObserver and one IntersectionObserver per scrolling column, not 100 of each.
 *
 * - Note placement: where an image's "Edit screenshot" note goes, beside the capture or beneath it.
 *   Every image used to walk its ancestors with getComputedStyle, measure itself and the scroller,
 *   and own two ResizeObserver targets; a resize made each of them read layout and set state. Here
 *   all images register with one controller. It measures in one pass (every read, then every write),
 *   writes the `data-note` attribute directly (no React render per image), and measures nothing at
 *   all while the window is narrow enough that notes always fold beneath.
 * - Proximity: an image is planned and drawn only once it is near the viewport (one IntersectionObserver
 *   per scroller). The latch is one-way: a screenshot that was drawn stays drawn.
 *
 * The controllers take their browser APIs as a host object, so they run under test with fakes.
 */

/** The side note is 182 px wide and sits 30 px to the right of the capture (see editor.css). */
export const NOTE_WIDTH = 182;
export const NOTE_GAP = 30;
/** At and below this window width the note always folds beneath the capture. */
export const FOLD_AT = 1000;
export const EDGE_MARGIN = 12;

export type NotePlacement = 'side' | 'below';

/** 'side' when the column has room right of the capture for the note, 'below' otherwise. */
export function placementFor(input: { innerWidth: number; boxRight: number; scrollerRight: number }): NotePlacement {
  const fits = input.innerWidth > FOLD_AT && input.scrollerRight - input.boxRight >= NOTE_GAP + NOTE_WIDTH + EDGE_MARGIN;
  return fits ? 'side' : 'below';
}

/** The editor's scrolling column. The shell marks it `.snap-scroller`; anywhere else, the nearest scrolling ancestor. */
export function scrollerOf(el: HTMLElement): HTMLElement | null {
  const marked = el.closest<HTMLElement>('.snap-scroller');
  if (marked) return marked;
  for (let node = el.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return node;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Note placement
// ---------------------------------------------------------------------------------------------

export interface SizeEntry {
  target: Element;
  width: number;
}

export interface PlacementHost {
  innerWidth(): number;
  /** Right edge of the scroller's content area (scrollbar excluded), or of the window without a scroller. */
  scrollerRight(scroller: HTMLElement | null): number;
  boxOf(el: HTMLElement): { right: number; width: number };
  /** One resize observer for everything; null where there is none. */
  createObserver(callback: (entries: SizeEntry[]) => void): SizeObserver | null;
  /** Run `fn` at the next frame; returns the cancel function. */
  nextFrame(fn: () => void): () => void;
  /** Run `fn` after the current task, before the browser paints. */
  microtask(fn: () => void): void;
}

export interface SizeObserver {
  observe(el: Element): void;
  unobserve(el: Element): void;
  disconnect(): void;
}

export interface PlacementObserver {
  /** Track `el`; `apply` is called with its placement first, then whenever it changes. Returns the stop function. */
  observe(el: HTMLElement, scroller: HTMLElement | null, apply: (placement: NotePlacement) => void): () => void;
  /** Number of images tracked (tests and diagnostics). */
  readonly size: number;
}

interface Tracked {
  el: HTMLElement;
  scroller: HTMLElement | null;
  apply(placement: NotePlacement): void;
  placement: NotePlacement | null;
  width: number;
  dirty: boolean;
}

/** A width change smaller than this is rounding between the observer's box and the measured one. */
const WIDTH_EPSILON = 0.5;

export function createPlacementObserver(host: PlacementHost): PlacementObserver {
  const tracked = new Map<HTMLElement, Tracked>();
  const scrollerRefs = new Map<HTMLElement, number>();
  const scrollerWidths = new Map<HTMLElement, number>();
  let observer: SizeObserver | null = null;
  let cancelFrame: (() => void) | null = null;
  let microtaskPending = false;

  function flush(): void {
    microtaskPending = false;
    cancelFrame?.();
    cancelFrame = null;
    const dirty: Tracked[] = [];
    for (const t of tracked.values()) if (t.dirty) dirty.push(t);
    if (dirty.length === 0) return;
    const innerWidth = host.innerWidth();
    // Reads first, for every image, then the writes: no layout is forced between two images.
    const next: { t: Tracked; placement: NotePlacement; width: number }[] = [];
    if (innerWidth <= FOLD_AT) {
      // Notes always fold beneath at this width: nothing to measure.
      for (const t of dirty) next.push({ t, placement: 'below', width: t.width });
    } else {
      const rights = new Map<HTMLElement | null, number>();
      for (const t of dirty) {
        const box = host.boxOf(t.el);
        let scrollerRight = rights.get(t.scroller);
        if (scrollerRight === undefined) {
          scrollerRight = host.scrollerRight(t.scroller);
          rights.set(t.scroller, scrollerRight);
        }
        next.push({ t, placement: placementFor({ innerWidth, boxRight: box.right, scrollerRight }), width: box.width });
      }
    }
    for (const { t, placement, width } of next) {
      t.dirty = false;
      t.width = width;
      if (t.placement === placement) continue;
      t.placement = placement;
      t.apply(placement);
    }
  }

  function scheduleFrame(): void {
    if (cancelFrame || microtaskPending) return;
    cancelFrame = host.nextFrame(() => {
      cancelFrame = null;
      flush();
    });
  }

  function onResize(entries: SizeEntry[]): void {
    let any = false;
    for (const { target, width } of entries) {
      const t = tracked.get(target as HTMLElement);
      if (t) {
        // A height-only change (the note moving beneath the capture) is not a reason to measure again.
        if (Math.abs(width - t.width) >= WIDTH_EPSILON) any = t.dirty = true;
      } else if (scrollerRefs.has(target as HTMLElement)) {
        const before = scrollerWidths.get(target as HTMLElement);
        scrollerWidths.set(target as HTMLElement, width);
        if (before === undefined || Math.abs(width - before) >= WIDTH_EPSILON) {
          for (const other of tracked.values()) if (other.scroller === target) any = other.dirty = true;
        }
      }
    }
    if (any) scheduleFrame();
  }

  return {
    observe(el, scroller, apply) {
      tracked.set(el, { el, scroller, apply, placement: null, width: 0, dirty: true });
      observer ??= host.createObserver(onResize);
      observer?.observe(el);
      if (scroller) {
        const refs = scrollerRefs.get(scroller) ?? 0;
        scrollerRefs.set(scroller, refs + 1);
        if (refs === 0) observer?.observe(scroller);
      }
      // Every image mounted in this task is measured together, before the first paint.
      if (!microtaskPending) {
        microtaskPending = true;
        host.microtask(flush);
      }
      return () => {
        if (tracked.get(el)?.apply !== apply) return;
        tracked.delete(el);
        observer?.unobserve(el);
        if (scroller) {
          const refs = (scrollerRefs.get(scroller) ?? 1) - 1;
          if (refs > 0) scrollerRefs.set(scroller, refs);
          else {
            scrollerRefs.delete(scroller);
            scrollerWidths.delete(scroller);
            observer?.unobserve(scroller);
          }
        }
        if (tracked.size === 0) {
          observer?.disconnect();
          observer = null;
          cancelFrame?.();
          cancelFrame = null;
        }
      };
    },
    get size() {
      return tracked.size;
    },
  };
}

const browserPlacementHost: PlacementHost = {
  innerWidth: () => window.innerWidth,
  scrollerRight: (scroller) =>
    scroller ? scroller.getBoundingClientRect().left + scroller.clientLeft + scroller.clientWidth : window.innerWidth,
  boxOf: (el) => el.getBoundingClientRect(),
  createObserver: (callback) =>
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver((entries) => callback(entries.map((e) => ({ target: e.target, width: e.contentRect.width })))),
  nextFrame: (fn) => {
    const id = requestAnimationFrame(fn);
    return () => cancelAnimationFrame(id);
  },
  microtask: (fn) => queueMicrotask(fn),
};

let sharedPlacement: PlacementObserver | null = null;

/** The one controller for every image of this tab. */
export function notePlacement(): PlacementObserver {
  sharedPlacement ??= createPlacementObserver(browserPlacementHost);
  return sharedPlacement;
}

// ---------------------------------------------------------------------------------------------
// Proximity
// ---------------------------------------------------------------------------------------------

/** How far beyond the scroller an image may be and still be drawn: a few screens, so scrolling meets finished images. */
export const NEAR_MARGIN = '1500px 0px';

export interface IntersectionLike {
  observe(el: Element): void;
  unobserve(el: Element): void;
  disconnect(): void;
}
export type IntersectionCtor = new (
  callback: (entries: { target: Element; isIntersecting: boolean }[]) => void,
  options: { root: Element | null; rootMargin: string },
) => IntersectionLike;

export interface NearObserver {
  /**
   * Call `onNear` once, when `el` first comes within the margin of `root` (the scroller; null for the
   * window). Returns the stop function. Where there is no IntersectionObserver, `onNear` runs at once.
   */
  observe(el: Element, root: Element | null, onNear: () => void): () => void;
}

export function createNearObserver(ctor: IntersectionCtor | undefined, rootMargin = NEAR_MARGIN): NearObserver {
  interface Group {
    io: IntersectionLike;
    callbacks: Map<Element, () => void>;
  }
  const groups = new Map<Element | null, Group>();
  return {
    observe(el, root, onNear) {
      if (!ctor) {
        onNear();
        return () => undefined;
      }
      let group = groups.get(root);
      if (!group) {
        const callbacks = new Map<Element, () => void>();
        const created: Group = {
          callbacks,
          io: new ctor(
            (entries) => {
              for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const fn = callbacks.get(entry.target);
                if (!fn) continue;
                callbacks.delete(entry.target);
                created.io.unobserve(entry.target);
                fn();
              }
            },
            { root, rootMargin },
          ),
        };
        groups.set(root, created);
        group = created;
      }
      const mine = group;
      mine.callbacks.set(el, onNear);
      mine.io.observe(el);
      return () => {
        if (mine.callbacks.get(el) !== onNear) return;
        mine.callbacks.delete(el);
        mine.io.unobserve(el);
        if (mine.callbacks.size === 0) {
          mine.io.disconnect();
          groups.delete(root);
        }
      };
    },
  };
}

let sharedNear: NearObserver | null = null;

/** The one proximity observer for every image of this tab (one IntersectionObserver per scroller). */
export function nearObserver(): NearObserver {
  sharedNear ??= createNearObserver(typeof IntersectionObserver === 'undefined' ? undefined : (IntersectionObserver as unknown as IntersectionCtor));
  return sharedNear;
}

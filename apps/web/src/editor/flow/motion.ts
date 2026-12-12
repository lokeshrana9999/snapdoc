/**
 * The one enter/exit helper and entrance stagger for flow layers (slash chooser, Source panel,
 * review, generated nodes). Decoration only: transforms and opacity through the Web Animations
 * API, never layout, never awaited by a save. Under reduced motion nothing animates and content
 * is final immediately. The motion gate in the flow-editor suite finds these by `[data-motion]`.
 */

export const EASE_ENTER = 'cubic-bezier(.2,.75,.22,1)';
export const LAYER_MS = 260;
export const RISE_PX = 6;
export const ENTRANCE_MS = 320;
export const STAGGER_MS = 75;
export const STAGGER_CAP = 6;

/** Live check (the OS preference can flip mid-preview). */
export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Fade + 6 px rise for a layer appearing. Returns the animation, or null under reduced motion. */
export function enter(el: Element): Animation | null {
  el.setAttribute('data-motion', 'enter');
  if (prefersReducedMotion() || typeof (el as HTMLElement).animate !== 'function') return null;
  return (el as HTMLElement).animate(
    [{ opacity: 0, transform: `translateY(${RISE_PX}px)` }, { opacity: 1, transform: 'none' }],
    { duration: LAYER_MS, easing: EASE_ENTER },
  );
}

/** The reverse, for a layer leaving. Resolves at once under reduced motion; never rejects. */
export function exit(el: Element): Promise<void> {
  el.setAttribute('data-motion', 'exit');
  if (prefersReducedMotion() || typeof (el as HTMLElement).animate !== 'function') return Promise.resolve();
  const animation = (el as HTMLElement).animate(
    [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(${RISE_PX}px)` }],
    { duration: LAYER_MS * 0.7, easing: 'ease-in' },
  );
  return animation.finished.then(() => undefined, () => undefined);
}

/**
 * Bounded opacity entrance for elements in stable-id order: 320 ms fade, 75 ms offsets, offsets
 * capped at six. Interrupts any entrance already running on the same elements (reversal).
 */
export function staggerEntrance(elements: readonly Element[]): Animation[] {
  if (prefersReducedMotion()) return [];
  return elements.flatMap((el, index) => {
    const node = el as HTMLElement | SVGElement;
    if (typeof node.animate !== 'function') return [];
    for (const running of node.getAnimations?.() ?? []) running.cancel();
    node.setAttribute('data-motion', 'entrance');
    return [node.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: ENTRANCE_MS,
      delay: Math.min(index, STAGGER_CAP) * STAGGER_MS,
      easing: EASE_ENTER,
      fill: 'backwards',
    })];
  });
}

/** Shared focus treatment: every flow control gets this class (2 px violet ring, 3 px offset in CSS). */
export const FOCUS_CLASS = 'flow-focus';

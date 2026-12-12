/**
 * Does the Konva z-order of the item shapes need rewriting after a reconcile?
 *
 * Array order is z-order, and a new shape is added on top. So the order only has to be
 * rewritten when something other than "same shapes", "shapes removed" or "shapes appended"
 * happened (an undo that re-inserts in the middle, a reorder). A style edit, a drag commit or
 * a selection never moves a shape, so those reconciles touch no z-order at all.
 */
export type OrderPlan = 'keep' | 'rewrite';

/**
 * @param previous ids that had shapes after the last reconcile, bottom to top
 * @param next ids that have shapes now, bottom to top
 * @param created ids whose shape was created in this reconcile (already added on top)
 */
export function planOrder(previous: readonly string[], next: readonly string[], created: ReadonlySet<string>): OrderPlan {
  if (created.size === 0 && previous.length === next.length) {
    for (let i = 0; i < next.length; i++) if (previous[i] !== next[i]) return 'rewrite';
    return 'keep';
  }
  const alive = new Set(next);
  const survivors = next.filter((id) => !created.has(id));
  const kept = previous.filter((id) => alive.has(id));
  if (survivors.length !== kept.length || survivors.some((id, i) => id !== kept[i])) return 'rewrite';
  // New shapes sit on top in creation order: right only if they are the last ones in the array too.
  const tail = next.slice(next.length - created.size);
  return tail.every((id) => created.has(id)) ? 'keep' : 'rewrite';
}

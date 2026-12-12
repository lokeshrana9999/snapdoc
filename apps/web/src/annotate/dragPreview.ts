/**
 * A drag preview: what a slider shows while it is being dragged, before anything is committed.
 *
 * The previewed item is painted by the Konva shape (and the selection handles) straight from
 * here. The store, its history and the saver see nothing until the control commits once, at the
 * end of the drag, so a drag is one store update and one undo step. One preview at a time: a new
 * `set` for another control commits the previous one first.
 *
 * The channel lives in the editor store as a field that never changes, so reading or writing it
 * notifies no store subscriber.
 */
import type { EditItem } from '@snapdoc/contracts';

export interface PreviewEntry {
  /** Which control is being dragged (stable per item and field). */
  key: string;
  /** The item previewed. */
  id: string;
  item: EditItem;
  /** The control's value, so the control can show it without holding state of its own. */
  value: number;
}

export interface DragPreview {
  /** Preview `entry`; `commit` runs once on flush and must write the final value to the store. */
  set(entry: PreviewEntry, commit: () => void): void;
  /** Commit the pending preview (if any) and clear it. */
  flush(): void;
  /** Drop the preview without committing. */
  cancel(): void;
  /** The current entry, or null. The same object until the next `set`/`flush`/`cancel`. */
  get(): PreviewEntry | null;
  subscribe(listener: () => void): () => void;
}

export function createDragPreview(): DragPreview {
  let entry: PreviewEntry | null = null;
  let commit: (() => void) | null = null;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };

  const preview: DragPreview = {
    set(next, run) {
      if (entry && entry.key !== next.key) {
        // Another control took over: finish the first one before this one starts.
        const previous = commit;
        entry = null;
        commit = null;
        previous?.();
      }
      entry = next;
      commit = run;
      notify();
    },
    flush() {
      if (!entry) return;
      const run = commit;
      entry = null;
      commit = null;
      // Commit first: listeners then see the committed item, not a stale preview.
      run?.();
      notify();
    },
    cancel() {
      if (!entry) return;
      entry = null;
      commit = null;
      notify();
    },
    get: () => entry,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return preview;
}

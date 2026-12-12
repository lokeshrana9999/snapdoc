/**
 * The editor's markdown for saving, without a long main-thread task on long documents.
 *
 * `pmToMarkdown(editor.getJSON())` stringifies the whole document on every save: 50-70 ms on the
 * 2,000-block perf document, felt as a hitch while typing. Here each top-level block's markdown is
 * cached by its ProseMirror node (immutable, shared across transactions that do not touch it), so a
 * save re-stringifies only the changed blocks (~0.6 ms after a one-block edit, measured) and the
 * output is byte-identical (`packages/markdown/test/incremental.test.ts`).
 *
 * A cold cache (just opened, or the content was replaced by a restore) costs one full pass, so the
 * cache is filled in idle slices after each document change; a save that comes first still works
 * and is exact, it just pays for what is not cached yet. `produce` stays synchronous, so the flush
 * on close, export and restore keep working as before.
 */
import type { Editor } from '@tiptap/core';
import type { Node as PMNodeObject } from '@tiptap/pm/model';
import { createIncrementalMarkdown, type PMNode } from '@snapdoc/markdown';
import { perfCount, perfNow, perfTime } from '../perf';

const topBlocks = (editor: Editor): PMNodeObject[] => {
  const out: PMNodeObject[] = [];
  editor.state.doc.forEach((child) => out.push(child));
  return out;
};

type Idle = (fn: (deadline: { timeRemaining(): number }) => void) => number;
const idle: Idle =
  typeof requestIdleCallback === 'function'
    ? (fn) => requestIdleCallback(fn, { timeout: 2000 })
    : (fn) => window.setTimeout(() => fn({ timeRemaining: () => 8 }), 50) as unknown as number;
const cancelIdle = (id: number) => (typeof cancelIdleCallback === 'function' ? cancelIdleCallback(id) : window.clearTimeout(id));

export interface DocSerialiser {
  /** The document's markdown now (synchronous). */
  produce(): string;
  /** Stop the idle warm-up (on unmount). */
  dispose(): void;
}

export function createDocSerialiser(editor: Editor): DocSerialiser {
  const inc = createIncrementalMarkdown<PMNodeObject>((node) => node.toJSON() as PMNode);
  let pending = 0;

  // Fill the cache in idle time, at most 8 ms a slice, until every block is cached.
  const warmSlice = (deadline: { timeRemaining(): number }) => {
    pending = 0;
    if (editor.isDestroyed) return;
    const done = inc.warm(topBlocks(editor), Math.min(8, Math.max(1, deadline.timeRemaining())));
    if (!done) pending = idle(warmSlice);
  };
  const scheduleWarm = () => {
    if (!pending) pending = idle(warmSlice);
  };
  const onUpdate = () => scheduleWarm();
  editor.on('update', onUpdate);
  editor.on('create', onUpdate);
  scheduleWarm();

  return {
    produce() {
      perfCount('serialise');
      const t0 = perfNow();
      const md = inc.markdown(topBlocks(editor));
      perfTime('serialise', perfNow() - t0);
      return md;
    },
    dispose() {
      editor.off('update', onUpdate);
      editor.off('create', onUpdate);
      if (pending) cancelIdle(pending);
      pending = 0;
    },
  };
}

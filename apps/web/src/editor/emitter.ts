/**
 * Turns bursts of editor updates into few markdown serialisations.
 *
 * `touch()` is called on every real edit (never on load). The text is produced after `ms` of
 * quiet, or at the latest `maxWaitMs` after the first unsent edit, and passed to `sink`.
 * `flush()` produces it now (page hide, switching documents). `cancel()` drops pending work
 * (a document was loaded into the editor programmatically).
 */
export interface Emitter {
  touch(): void;
  flush(): void;
  cancel(): void;
}

export interface EmitterOptions {
  produce(): string;
  sink(markdown: string): void;
  ms?: number;
  maxWaitMs?: number;
}

export function createEmitter({ produce, sink, ms = 150, maxWaitMs = 1000 }: EmitterOptions): Emitter {
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let firstAt = 0;

  const clear = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  const flush = (): void => {
    clear();
    if (!dirty) return;
    // Stay dirty if serialising throws, so the next flush (page hide, doc switch) tries again.
    const markdown = produce();
    dirty = false;
    sink(markdown);
  };

  return {
    touch() {
      const now = Date.now();
      if (!dirty) firstAt = now;
      dirty = true;
      clear();
      timer = setTimeout(flush, Math.max(0, Math.min(ms, firstAt + maxWaitMs - now)));
    },
    flush,
    cancel() {
      clear();
      dirty = false;
    },
  };
}

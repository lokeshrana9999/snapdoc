/**
 * Small caches for the history drawer's pictures. A version never changes, so what was drawn for it
 * (a thumbnail, a composited image, the whole preview page) can be reused when the user comes back
 * to the tab or the version. Pure and DOM-free, so it is tested in Node.
 *
 * Keys carry everything the picture depends on (the original's hash, the layer's hash, whether
 * today's original is still the one the version saw, the size), so a picture is only ever reused for
 * the same pixels and the same layer: a version always shows its own layer, never another's.
 */
import type { VersionDetail } from '@snapdoc/contracts';

/** A least-recently-used map bounded by entry count and by the total length of its string values. */
export class SizedLru {
  private readonly map = new Map<string, string>();
  private chars = 0;

  constructor(
    private readonly maxEntries: number,
    private readonly maxChars: number,
  ) {}

  get size(): number {
    return this.map.size;
  }

  get(key: string): string | undefined {
    const value = this.map.get(key);
    if (value === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: string, value: string): void {
    const old = this.map.get(key);
    if (old !== undefined) {
      this.chars -= old.length;
      this.map.delete(key);
    }
    // A value larger than the whole budget is not kept (it would evict everything for one entry).
    if (value.length > this.maxChars) return;
    this.map.set(key, value);
    this.chars += value.length;
    while (this.map.size > this.maxEntries || this.chars > this.maxChars) {
      const oldest = this.map.keys().next().value as string;
      this.chars -= (this.map.get(oldest) as string).length;
      this.map.delete(oldest);
    }
  }

  clear(): void {
    this.map.clear();
    this.chars = 0;
  }
}

type VersionImage = NonNullable<VersionDetail['images']>[number];

/**
 * What one drawn image of a version depends on. Null when the layer has no hash (nothing safe to key
 * on): such an image is drawn every time rather than risk showing another layer's picture.
 */
export function imageKey(docId: string, image: VersionImage, width: number): string | null {
  if (image.layer && !image.layerSha) return null;
  return [docId, image.name, image.sha256 ?? 'none', image.layerSha ?? 'none', image.originalMatches ? 'match' : 'other', width].join('|');
}

/** What the whole preview page depends on: the version, its title, and every image's key at preview size. */
export function previewKey(docId: string, detail: VersionDetail, title: string, width: number): string | null {
  const parts: string[] = [docId, detail.version.id, detail.version.manifestSha ?? 'none', title];
  for (const image of detail.images ?? []) {
    const key = imageKey(docId, image, width);
    if (key === null) return null;
    parts.push(key);
  }
  return parts.join('\n');
}

/**
 * One at a time, each after a turn of the event loop, so a version with many images never holds the
 * main thread for the sum of their composites (each composite and PNG encode is synchronous work).
 */
export function createSerialQueue(yieldToMain: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, 0))) {
  let tail: Promise<unknown> = Promise.resolve();
  return function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = tail.then(yieldToMain).then(task);
    tail = run.catch(() => undefined);
    return run;
  };
}

interface Flight {
  promise: Promise<string | undefined>;
  /** Callers still waiting for the result. */
  waiters: number;
  settled: boolean;
}

/**
 * Run `produce` once per key at a time and keep a successful string result in `cache`.
 * - Callers asking for a key that is being produced share the one promise.
 * - A caller can pass an AbortSignal; when every caller of a flight has aborted, `wanted()` turns
 *   false, so the producer can skip work nobody waits for (the next ask starts a fresh flight).
 * - `undefined` (nothing to show) and failures are not kept, so the next ask tries again.
 */
export function createCachedProducer(cache: SizedLru) {
  const flights = new Map<string, Flight>();
  return {
    peek: (key: string): string | undefined => cache.get(key),
    run(
      key: string | null,
      produce: (wanted: () => boolean) => Promise<string | undefined>,
      signal?: AbortSignal,
    ): Promise<string | undefined> {
      if (key === null) return produce(() => !signal?.aborted);
      const hit = cache.get(key);
      if (hit !== undefined) return Promise.resolve(hit);
      let flight = flights.get(key);
      if (flight) flight.waiters++;
      else {
        const created: Flight = { promise: Promise.resolve(undefined), waiters: 1, settled: false };
        const wanted = () => {
          if (created.waiters > 0) return true;
          // Nobody is waiting any more: drop the flight so a later ask does not join a skipped one.
          if (flights.get(key) === created) flights.delete(key);
          return false;
        };
        created.promise = produce(wanted)
          .then((value) => {
            if (value !== undefined) cache.set(key, value);
            return value;
          })
          .finally(() => {
            created.settled = true;
            if (flights.get(key) === created) flights.delete(key);
          });
        flights.set(key, created);
        flight = created;
      }
      const mine = flight;
      const leave = () => {
        if (!mine.settled) mine.waiters--;
      };
      if (signal?.aborted) leave();
      else signal?.addEventListener('abort', leave, { once: true });
      return mine.promise;
    },
  };
}

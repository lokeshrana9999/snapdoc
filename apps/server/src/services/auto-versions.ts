/**
 * Idle auto-versions: every saved change (text or image edit) re-arms a per-document timer; when
 * a document has been quiet for `idleMs` it gets an `auto` version (deduped by manifest sha, so a
 * quiet document never piles up copies). On shutdown pending checkpoints run at once.
 */
import type { ChangeListener, Timers } from '../ports.js';

export const DEFAULT_IDLE_MS = 60_000;

export class AutoVersions implements ChangeListener {
  private readonly pending = new Map<string, unknown>();
  private stopped = false;

  constructor(
    private readonly timers: Timers,
    /** Take the version; errors are reported to `log`, never thrown into a save. */
    private readonly checkpoint: (docId: string) => void,
    private readonly idleMs: number = DEFAULT_IDLE_MS,
    private readonly log: (message: string) => void = () => undefined,
  ) {}

  changed(docId: string): void {
    if (this.stopped) return;
    const existing = this.pending.get(docId);
    if (existing !== undefined) this.timers.clearTimeout(existing);
    this.pending.set(docId, this.timers.setTimeout(() => this.fire(docId), this.idleMs));
  }

  /** Documents with a checkpoint waiting. */
  waiting(): string[] {
    return [...this.pending.keys()];
  }

  private fire(docId: string): void {
    this.pending.delete(docId);
    try {
      this.checkpoint(docId);
    } catch (error) {
      this.log(`auto-version of ${docId} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Run every waiting checkpoint now and take no more (server shutdown). */
  flushAndStop(): void {
    this.stopped = true;
    for (const [docId, handle] of [...this.pending]) {
      this.timers.clearTimeout(handle);
      this.fire(docId);
    }
  }
}

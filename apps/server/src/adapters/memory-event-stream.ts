import type { EventStream, ExportEvent } from '../ports.js';

/** In-process fan-out. The production event stream (one server process) and the test fake. */
export class MemoryEventStream implements EventStream {
  private readonly listeners = new Set<(event: ExportEvent) => void>();
  /** Every event published, oldest first; tests read it. Capped so a long-running server does not grow. */
  readonly history: ExportEvent[] = [];
  constructor(private readonly historyLimit = 1000) {}

  publish(event: ExportEvent): void {
    this.history.push(event);
    if (this.history.length > this.historyLimit) this.history.splice(0, this.history.length - this.historyLimit);
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        /* one broken listener (eg a closed socket) must not stop the others */
      }
    }
  }

  subscribe(listener: (event: ExportEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get listenerCount(): number {
    return this.listeners.size;
  }
}

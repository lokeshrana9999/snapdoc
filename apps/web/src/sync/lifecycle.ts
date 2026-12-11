import type { DocSync } from './docSync';

interface Listenable {
  addEventListener(type: string, fn: () => void): void;
  removeEventListener(type: string, fn: () => void): void;
}
interface VisibilityTarget extends Listenable {
  visibilityState: string;
}

/**
 * Flush on `pagehide` and when the tab becomes hidden, so a close, reload or tab switch
 * sends the latest text. `keepalive` lets the PUT outlive the page; docSync drops it above
 * 60 KiB (the IndexedDB draft is the safety net then). Returns an uninstall function.
 * `win` / `doc` are injectable for tests.
 */
export function installLifecycle(
  sync: Pick<DocSync, 'flush'>,
  targets: { win?: Listenable; doc?: VisibilityTarget } = {},
): () => void {
  const win = targets.win ?? (typeof window !== 'undefined' ? window : undefined);
  const doc = targets.doc ?? (typeof document !== 'undefined' ? document : undefined);

  const onPageHide = (): void => {
    void sync.flush({ keepalive: true });
  };
  const onVisibility = (): void => {
    if (doc?.visibilityState === 'hidden') void sync.flush({ keepalive: true });
  };

  win?.addEventListener('pagehide', onPageHide);
  doc?.addEventListener('visibilitychange', onVisibility);
  return () => {
    win?.removeEventListener('pagehide', onPageHide);
    doc?.removeEventListener('visibilitychange', onVisibility);
  };
}

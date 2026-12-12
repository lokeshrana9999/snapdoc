import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DocId } from '@snapdoc/contracts';
import { listExports } from '../api';
import { useToast } from '../shell/Toast';
import type { DocSync } from '../sync';
import { subscribeJobEvents } from './events';
import { exportStore } from './store';
import { startExport } from './startExport';

export interface Exporter {
  /** Request an export of the open document. Never blocks the editor; resolves when the job is queued or refused. */
  run(opts?: { force?: boolean }): Promise<void>;
  /** True while a request is being sent (the button greys out for that moment only). */
  busy: boolean;
  disabled: boolean;
}

/**
 * Wires the export flow to the open document: keeps the tab's job stream running, requests
 * exports (saving first), shows the job in the tray at once, and toasts failures and, for jobs
 * requested in this tab, completion.
 */
export function useExporter(docId: DocId | null, sync: DocSync | null, flushPending: () => void): Exporter {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const requested = useRef(new Set<string>());
  const toastRef = useRef(toast);
  toastRef.current = toast;

  // One stream for the tab while a document is open; every event lands in the store.
  // Keyed on "a doc is open", not on which one, so switching documents keeps the same stream.
  const hasDoc = docId !== null;
  useEffect(() => {
    if (!hasDoc) return;
    return subscribeJobEvents((job) => exportStore.getState().upsert(job));
  }, [hasDoc]);

  // Catch up on this document's earlier jobs (the stream only replays the most recent ones).
  useEffect(() => {
    if (!docId) return;
    let cancelled = false;
    listExports(docId).then(
      (jobs) => {
        if (!cancelled) exportStore.getState().upsertMany(jobs);
      },
      () => undefined, // the tray still fills from the stream
    );
    return () => {
      cancelled = true;
    };
  }, [docId]);

  // "PDF ready" for jobs this tab asked for.
  const announce = useCallback((jobs: ReturnType<typeof exportStore.getState>['jobs']) => {
    // Nothing asked for in this tab: every other store change (open, replays, other jobs) is a no-op.
    if (requested.current.size === 0) return;
    for (const id of [...requested.current]) {
      const job = jobs[id];
      if (job?.state === 'done') {
        requested.current.delete(id);
        toastRef.current.show('PDF ready - download it from the export tray');
      } else if (job && (job.state === 'failed' || job.state === 'canceled')) {
        requested.current.delete(id);
      }
    }
  }, []);
  useEffect(() => exportStore.subscribe((state) => announce(state.jobs)), [announce]);

  const run = useCallback(
    async (opts: { force?: boolean } = {}) => {
      if (!docId || busy) return;
      setBusy(true);
      try {
        const result = await startExport({ docId, sync, flushPending, force: opts.force });
        if (!result.ok) {
          toastRef.current.show(result.message, 'error');
          return;
        }
        const { job } = result.accepted;
        requested.current.add(job.id);
        // One store update: the job and the open tray. The subscription below announces a completion
        // that arrives later; the stream may have delivered 'done' before this response, so check now.
        exportStore.getState().accept(job);
        announce(exportStore.getState().jobs);
      } finally {
        setBusy(false);
      }
    },
    [docId, sync, flushPending, busy, announce],
  );

  // Stable while nothing changed, so the tray and button (memoised) skip the shell's renders.
  const disabled = !docId;
  return useMemo(() => ({ run, busy, disabled }), [run, busy, disabled]);
}

/**
 * One open document: load it (with any local draft), run its save loop, and tear both down when
 * the document changes. The editor owns serialisation; it registers a "flush pending" function
 * here so that leaving the page or the document sends the very latest text first.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocId } from '@snapdoc/contracts';
import { createDocSync, discardDraft, installLifecycle, loadDocWithDraft, type Draft, type DocSync } from '../sync';

/** Markdown to put in the editor. A new `n` means "replace what is shown"; it never counts as an edit. */
export interface EditorLoad {
  markdown: string;
  n: number;
}

export type Session =
  | { status: 'idle' }
  | { status: 'loading'; docId: DocId }
  | { status: 'error'; docId: DocId; message: string }
  | {
      status: 'ready';
      docId: DocId;
      sync: DocSync;
      load: EditorLoad;
      /** Unsaved work from an older revision, offered (never applied) in a banner. */
      staleDraft: Draft | null;
      conflict: boolean;
    };

type Ready = Extract<Session, { status: 'ready' }>;

export interface SessionControls {
  session: Session;
  /** The editor registers how to serialise pending edits right now. */
  setFlusher(fn: (() => void) | null): void;
  retry(): void;
  restoreStaleDraft(): void;
  discardStaleDraft(): void;
  keepMine(): void;
  acceptTheirs(): void;
}

export function useDocSession(docId: DocId | null): SessionControls {
  const [session, setSession] = useState<Session>({ status: 'idle' });
  const [attempt, setAttempt] = useState(0);
  const flusher = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!docId) {
      setSession({ status: 'idle' });
      return;
    }
    let cancelled = false;
    let live: { sync: DocSync; uninstall(): void } | null = null;
    setSession({ status: 'loading', docId });

    loadDocWithDraft(docId)
      .then((loaded) => {
        if (cancelled) return;
        const sync = createDocSync({
          docId,
          initial: loaded.doc,
          initialDraft: loaded.source === 'draft' ? loaded.markdown : undefined,
          onConflict: () => setSession((s) => (s.status === 'ready' && s.sync === sync ? { ...s, conflict: true } : s)),
        });
        // Serialise pending edits before the lifecycle flush reads the sync state.
        const uninstall = installLifecycle({
          flush: (opts) => {
            flusher.current?.();
            return sync.flush(opts);
          },
        });
        live = { sync, uninstall };
        setSession({
          status: 'ready',
          docId,
          sync,
          load: { markdown: loaded.markdown, n: 0 },
          staleDraft: loaded.staleDraft ?? null,
          conflict: false,
        });
      })
      .catch((error: unknown) => {
        if (!cancelled) setSession({ status: 'error', docId, message: error instanceof Error ? error.message : String(error) });
      });

    return () => {
      cancelled = true;
      if (!live) return;
      const { sync, uninstall } = live;
      flusher.current?.();
      flusher.current = null;
      uninstall();
      void sync.flush().finally(() => sync.dispose());
    };
  }, [docId, attempt]);

  const patchReady = useCallback((fn: (s: Ready) => Ready) => setSession((s) => (s.status === 'ready' ? fn(s) : s)), []);
  const setFlusher = useCallback((fn: (() => void) | null) => {
    flusher.current = fn;
  }, []);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const restoreStaleDraft = useCallback(() => {
    if (session.status !== 'ready' || !session.staleDraft) return;
    const { markdown } = session.staleDraft;
    session.sync.change(markdown); // a deliberate choice by the user: this is an edit
    patchReady((s) => ({ ...s, staleDraft: null, load: { markdown, n: s.load.n + 1 } }));
  }, [session, patchReady]);

  const discardStaleDraft = useCallback(() => {
    if (session.status !== 'ready') return;
    void discardDraft(session.docId);
    patchReady((s) => ({ ...s, staleDraft: null }));
  }, [session, patchReady]);

  const keepMine = useCallback(() => {
    if (session.status !== 'ready') return;
    patchReady((s) => ({ ...s, conflict: false }));
    void session.sync.resolve('mine');
  }, [session, patchReady]);

  const acceptTheirs = useCallback(() => {
    if (session.status !== 'ready') return;
    const { sync } = session;
    // The server text goes into the editor without change(): it is already saved.
    void sync.resolve('theirs').then((markdown) => patchReady((s) => ({ ...s, conflict: false, load: { markdown, n: s.load.n + 1 } })));
  }, [session, patchReady]);

  return { session, setFlusher, retry, restoreStaleDraft, discardStaleDraft, keepMine, acceptTheirs };
}

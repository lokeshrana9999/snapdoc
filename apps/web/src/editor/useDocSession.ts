/**
 * One open document: load it (with any local draft), run its save loop, and tear both down when
 * the document changes. The editor owns serialisation; it registers its pending-edit controls
 * here so that leaving the page or the document sends the very latest text first.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocId, RestoreResponse } from '@snapdoc/contracts';
import { publishEdit } from '../annotate/editVersion';
import { createDocSync, discardDraft, getDraft, installLifecycle, loadDocWithDraft, type Draft, type DocSync, type SavedDoc } from '../sync';

/** Markdown to put in the editor. A new `n` remounts the editor with it; it never counts as an edit. */
export interface EditorLoad {
  markdown: string;
  n: number;
}

/** Controls over edits the editor has typed but not yet handed to the sync. */
export interface PendingEdits {
  /** Serialise now and pass the text to sync.change(). */
  flush(): void;
  /** Drop them (the editor is about to be replaced by a load). */
  cancel(): void;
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
  /** The editor registers how to flush or drop its pending edits. */
  setPending(controls: PendingEdits | null): void;
  /** Hand edits typed but not yet serialised to the sync (call before sync.flush()). */
  flushPending(): void;
  retry(): void;
  restoreStaleDraft(): void;
  discardStaleDraft(): void;
  keepMine(): void;
  acceptTheirs(): void;
  /**
   * Send everything typed so the server holds the latest text (before taking or restoring a
   * version). False when it could not: a conflict is waiting or the save failed.
   */
  settle(): Promise<boolean>;
  /** A restore changed the server: load its text into the editor and its layers into the images. */
  applyRestore(result: RestoreResponse): Promise<void>;
}

/** Run a step whose failure must not stop the teardown steps after it. */
function attempt(step: () => void): void {
  try {
    step();
  } catch (error) {
    console.error('[session]', error);
  }
}

/**
 * `onSaved` hears every acknowledged save of any document this hook has opened, with that document's
 * id (a document left a moment ago still delivers its last save). Read through a ref: a new
 * function never restarts the session.
 */
export function useDocSession(docId: DocId | null, onSaved?: (docId: DocId, saved: SavedDoc) => void): SessionControls {
  const [session, setSession] = useState<Session>({ status: 'idle' });
  const [attempts, setAttempts] = useState(0);
  const pending = useRef<PendingEdits | null>(null);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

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
          onSaved: (saved) => onSavedRef.current?.(docId, saved),
          onConflict: () => setSession((s) => (s.status === 'ready' && s.sync === sync ? { ...s, conflict: true } : s)),
        });
        // Serialise pending edits before the lifecycle flush reads the sync state.
        const uninstall = installLifecycle({
          flush: (opts) => {
            attempt(() => pending.current?.flush());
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
      attempt(() => pending.current?.flush());
      pending.current = null;
      attempt(uninstall);
      void sync.flush().finally(() => sync.dispose());
    };
  }, [docId, attempts]);

  const patchReady = useCallback((fn: (s: Ready) => Ready) => setSession((s) => (s.status === 'ready' ? fn(s) : s)), []);
  const setPending = useCallback((controls: PendingEdits | null) => {
    pending.current = controls;
  }, []);
  const flushPending = useCallback(() => attempt(() => pending.current?.flush()), []);
  const retry = useCallback(() => setAttempts((n) => n + 1), []);

  const restoreStaleDraft = useCallback(() => {
    if (session.status !== 'ready' || !session.staleDraft) return;
    const { markdown } = session.staleDraft;
    attempt(() => pending.current?.cancel()); // typed-but-unsent edits are replaced by the restore
    session.sync.change(markdown); // a deliberate choice by the user: this is an edit
    patchReady((s) => ({ ...s, staleDraft: null, load: { markdown, n: s.load.n + 1 } }));
  }, [session, patchReady]);

  const discardStaleDraft = useCallback(() => {
    if (session.status !== 'ready' || !session.staleDraft) return;
    const { docId: id, sync, staleDraft } = session;
    patchReady((s) => ({ ...s, staleDraft: null }));
    // The stored draft slot is shared with live edits. Once the user has edited (or the sync
    // has anything unsaved) it holds their work, not the stale text, so only hide the banner.
    attempt(() => pending.current?.flush());
    if (sync.getState().status !== 'saved') return;
    void getDraft(id)
      .then((stored) => {
        if (stored && stored.markdown === staleDraft.markdown && stored.savedAt === staleDraft.savedAt) return discardDraft(id);
      })
      .catch((error: unknown) => console.warn('[session] could not discard draft', error));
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
    void sync.resolve('theirs').then((markdown) => {
      attempt(() => pending.current?.cancel());
      patchReady((s) => ({ ...s, conflict: false, load: { markdown, n: s.load.n + 1 } }));
    });
  }, [session, patchReady]);

  const settle = useCallback(async (): Promise<boolean> => {
    if (session.status !== 'ready') return false;
    attempt(() => pending.current?.flush());
    await session.sync.flush();
    return session.sync.getState().status === 'saved';
  }, [session]);

  const applyRestore = useCallback(async (result: RestoreResponse): Promise<void> => {
    if (session.status !== 'ready') return;
    const { docId: id, sync } = session;
    attempt(() => pending.current?.cancel()); // the restored text replaces anything typed meanwhile
    await sync.adopt({ rev: result.rev, markdown: result.markdown });
    for (const image of result.images) publishEdit(id, image.name, image.layer);
    patchReady((s) => (s.sync === sync ? { ...s, conflict: false, staleDraft: null, load: { markdown: result.markdown, n: s.load.n + 1 } } : s));
  }, [session, patchReady]);

  return {
    session, setPending, flushPending, retry, restoreStaleDraft, discardStaleDraft, keepMine, acceptTheirs, settle, applyRestore,
  };
}

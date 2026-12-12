/**
 * Crash-safe save loop for one document. Framework-agnostic.
 *
 * Invariants:
 * - change() writes the IndexedDB draft before any PUT is sent; draft writes are serialized
 *   and coalesced (only the latest snapshot is written), so an older draft never overwrites a
 *   newer one. A hung IndexedDB delays a PUT by at most DRAFT_WAIT_MS.
 * - One PUT in flight. Changes made meanwhile coalesce into one follow-up PUT carrying the
 *   latest text and the rev returned by the previous PUT.
 * - The draft is cleared only when the server acknowledged exactly the text now in memory.
 * - Network errors, 5xx, 408 and 429 keep the draft and retry with backoff (1 s .. 30 s).
 *   Other 4xx and unparseable responses stop auto-retry (status 'unsaved', `error` set); the
 *   next change() or flush() tries again.
 * - 409 stops saving until resolve('mine' | 'theirs'), unless the server's text is already
 *   ours (a lost response followed by a retry), which is adopted silently.
 */
import type { DocDetail, DocId, SaveConflict } from '@snapdoc/contracts';
import { ApiError, saveDoc, type SaveResult } from '../api';
import { clearDraft, putDraft, type Draft } from './drafts';

export type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'offline' | 'conflict';

export interface SaveState {
  status: SaveStatus;
  /** Epoch ms of the last acknowledged save, or null if none happened in this session. */
  lastSavedAt: number | null;
  /** Server revision the next PUT will be conditional on. */
  rev: number;
  /** Message of the last failed attempt (offline, or 'unsaved' after a permanent error), else null. */
  error: string | null;
}

/** What the server now holds for the document, as far as the document list is concerned. */
export interface SavedDoc {
  markdown: string;
  rev: number;
  /** The server's `updatedAt` for that revision. */
  updatedAt: string;
}

export interface DocSync {
  /** Record the editor's latest markdown. Returns immediately; saving happens in the background. */
  change(markdown: string): void;
  /** Send now if there are unsaved changes. Resolves when the attempt settles. */
  flush(opts?: { keepalive?: boolean }): Promise<void>;
  /**
   * Resolve a conflict. 'mine': PUT the local text conditional on the server's current rev.
   * 'theirs': adopt the server text and drop the draft. Resolves with the markdown that is now
   * the live text (for 'theirs' the editor must load it). No-op outside the conflict state.
   */
  resolve(choice: 'mine' | 'theirs'): Promise<string>;
  /**
   * The server now holds `markdown` at `rev` because of something other than this sync (a version
   * restore). Waits for a request in flight, then takes that as the saved state: any conflict,
   * pending text and draft are dropped. The editor must load `markdown`.
   */
  adopt(server: { rev: number; markdown: string }): Promise<void>;
  getState(): SaveState;
  /** The listener runs after every state change. Returns an unsubscribe function. */
  subscribe(fn: () => void): () => void;
  /** Resolves once all queued IndexedDB draft writes have finished. */
  draftsSettled(): Promise<void>;
  /** Clear timers and listeners; results of a request still in flight are ignored. Does not flush. */
  dispose(): void;
}

export interface DocSyncOptions {
  docId: DocId;
  initial: DocDetail;
  /**
   * Recovered local work (`LoadedDoc.markdown` when `source === 'draft'`). createDocSync calls
   * change() with it, so it is saved next. Leave undefined for a doc opened from the server:
   * opening must never call change().
   */
  initialDraft?: string;
  onConflict?: (conflict: SaveConflict, mineMarkdown: string) => void;
  /**
   * The server acknowledged a save (or its text turned out to be ours, or a conflict handed us its
   * text). Lets the owner patch what it shows about the document (the list title) without asking
   * the server again. Not called for restores: `adopt()` callers already hold that response.
   */
  onSaved?: (saved: SavedDoc) => void;
  /** Injection points for tests. Defaults: ../api, Date.now, global timers, window. */
  api?: { saveDoc: (id: DocId, markdown: string, baseRev: number, opts?: { keepalive?: boolean }) => Promise<SaveResult> };
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  /** Where the 'online' event comes from. Default window (none outside a browser). */
  target?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
  debounceMs?: number;
  maxWaitMs?: number;
}

export const DEBOUNCE_MS = 400;
export const MAX_WAIT_MS = 2000;
export const BACKOFF_MIN_MS = 1000;
export const BACKOFF_MAX_MS = 30_000;
/** Longest a PUT waits for queued draft writes before going ahead anyway. */
export const DRAFT_WAIT_MS = 1500;
/** Browsers cap keepalive request bodies at 64 KiB; stay under it. */
export const KEEPALIVE_MAX_BYTES = 60 * 1024;

/** Retrying cannot help: a 4xx other than 408/429, or a response that does not parse. */
function isPermanent(e: unknown): boolean {
  if (e instanceof ApiError) return e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;
  return e instanceof Error && (e.name === 'ZodError' || e.name === 'SyntaxError');
}

export function createDocSync(opts: DocSyncOptions): DocSync {
  const { docId } = opts;
  const api = opts.api ?? { saveDoc };
  const now = opts.now ?? (() => Date.now());
  const setT = opts.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const clearT = opts.clearTimeout ?? ((h) => globalThis.clearTimeout(h as number));
  const debounceMs = opts.debounceMs ?? DEBOUNCE_MS;
  const maxWaitMs = opts.maxWaitMs ?? MAX_WAIT_MS;
  const target = opts.target === undefined ? (typeof window !== 'undefined' ? window : null) : opts.target;

  let rev = opts.initial.rev;
  /** Last text the server is known to hold. */
  let acked = opts.initial.markdown;
  /** Latest text from the editor. */
  let current = acked;
  /** Text of the PUT in flight, or last sent without an answer; null once acknowledged. */
  let sentText: string | null = null;
  /** Last text sent by a keepalive flush that bypassed the in-flight request. */
  let firedText: string | null = null;
  let lastChangeAt = 0;
  let firstDirtyAt: number | null = null;
  let lastSavedAt: number | null = null;
  let error: string | null = null;
  let offline = false;
  let attempt = 0;
  let conflict: SaveConflict | null = null;
  let disposed = false;
  let adopting = false;
  let inflight: Promise<void> | null = null;
  let debounceTimer: unknown = null;
  let retryTimer: unknown = null;
  let idbTail: Promise<void> = Promise.resolve();
  /** Latest draft snapshot not yet written; older queued snapshots are skipped. */
  let pendingDraft: Draft | null = null;

  const listeners = new Set<() => void>();
  let state: SaveState = { status: 'saved', lastSavedAt, rev, error };

  const isDirty = (): boolean => current !== acked;

  function computeStatus(): SaveStatus {
    if (conflict) return 'conflict';
    if (offline) return 'offline';
    if (inflight) return 'saving';
    return isDirty() ? 'unsaved' : 'saved';
  }

  function refresh(): void {
    const status = computeStatus();
    if (
      status === state.status &&
      lastSavedAt === state.lastSavedAt &&
      rev === state.rev &&
      error === state.error
    ) {
      return;
    }
    state = { status, lastSavedAt, rev, error };
    if (disposed) return;
    for (const fn of [...listeners]) fn();
  }

  // --- IndexedDB draft queue: strictly ordered, never throws -------------------------------

  function enqueue(task: () => Promise<void> | void): void {
    idbTail = idbTail
      .then(task)
      .catch((e: unknown) => console.warn('[sync] draft write failed', e));
  }

  function writeDraft(): void {
    pendingDraft = {
      docId,
      baseRev: rev,
      markdown: current,
      ...(sentText !== null && sentText !== current ? { pendingMarkdown: sentText } : {}),
      savedAt: now(),
    };
    enqueue(() => {
      const d = pendingDraft;
      pendingDraft = null;
      return d ? putDraft(d) : undefined;
    });
  }

  function enqueueClear(onlyIfClean: boolean): void {
    if (!onlyIfClean) pendingDraft = null;
    enqueue(() => (!onlyIfClean || current === acked ? clearDraft(docId) : undefined));
  }

  /** Wait for queued draft writes, but never longer than DRAFT_WAIT_MS (hung IndexedDB). */
  async function draftsOrTimeout(): Promise<void> {
    let handle: unknown;
    const timeout = new Promise<void>((r) => {
      handle = setT(r, DRAFT_WAIT_MS);
    });
    await Promise.race([idbTail, timeout]);
    clearT(handle);
  }

  // --- timers and failure bookkeeping -----------------------------------------------------

  function clearTimers(): void {
    if (debounceTimer !== null) clearT(debounceTimer);
    if (retryTimer !== null) clearT(retryTimer);
    debounceTimer = null;
    retryTimer = null;
  }

  /** Nothing left to save: forget past failures so the status does not stick at 'offline'. */
  function resetFailure(): void {
    offline = false;
    error = null;
    attempt = 0;
    if (retryTimer !== null) clearT(retryTimer);
    retryTimer = null;
  }

  /** (Re)arm the debounce timer. While a request is in flight, its completion re-arms. */
  function schedule(): void {
    if (disposed || conflict || offline || inflight || !isDirty()) return;
    if (debounceTimer !== null) clearT(debounceTimer);
    const t = now();
    const due = Math.min(lastChangeAt + debounceMs, (firstDirtyAt ?? t) + maxWaitMs);
    debounceTimer = setT(() => {
      debounceTimer = null;
      void send(false);
    }, Math.max(0, due - t));
  }

  // --- sending ----------------------------------------------------------------------------

  function bodyBytes(markdown: string): number {
    return new TextEncoder().encode(JSON.stringify({ markdown })).length;
  }

  function send(keepalive: boolean): Promise<void> {
    if (disposed) return Promise.resolve();
    if (inflight) return inflight;
    if (conflict) {
      refresh();
      return Promise.resolve();
    }
    if (!isDirty()) {
      clearTimers();
      resetFailure();
      refresh();
      return Promise.resolve();
    }
    clearTimers();
    const text = current;
    const baseRev = rev;
    const useKeepalive = keepalive && bodyBytes(text) <= KEEPALIVE_MAX_BYTES;
    firstDirtyAt = null;
    sentText = text;
    inflight = run(text, baseRev, useKeepalive);
    refresh();
    return inflight;
  }

  async function run(text: string, baseRev: number, keepalive: boolean): Promise<void> {
    let result: SaveResult;
    // Yield first so `inflight` is assigned before any synchronous failure path clears it.
    await Promise.resolve();
    try {
      // Draft before network. A keepalive flush runs during pagehide: don't wait for IDB there,
      // the draft write for this text was already started by change().
      if (!keepalive) await draftsOrTimeout();
      result = await api.saveDoc(docId, text, baseRev, { keepalive });
    } catch (e) {
      inflight = null;
      if (!disposed) onFailure(e);
      return;
    }
    inflight = null;
    if (disposed) return;
    if (result.ok) onSaved(text, result.value.rev, result.value.updatedAt);
    else onConflictResponse(result.conflict);
  }

  function notifySaved(saved: SavedDoc): void {
    if (!opts.onSaved) return;
    try {
      opts.onSaved(saved);
    } catch (e) {
      console.warn('[sync] onSaved listener failed', e);
    }
  }

  /** The server holds `text` at `newRev` (acknowledged, or discovered through a 409). */
  function onSaved(text: string, newRev: number, updatedAt: string): void {
    rev = newRev;
    acked = text;
    sentText = null;
    firedText = null;
    attempt = 0;
    offline = false;
    error = null;
    lastSavedAt = now();
    if (current === text) {
      firstDirtyAt = null;
      // Only clear if nothing newer was typed by the time this runs (a newer put would follow it).
      enqueueClear(true);
    } else {
      // Newer text arrived during the PUT: keep it as a draft based on the new rev.
      firstDirtyAt ??= now();
      writeDraft();
    }
    refresh();
    notifySaved({ markdown: text, rev: newRev, updatedAt });
    schedule();
  }

  function onFailure(e: unknown): void {
    error = e instanceof Error ? e.message : String(e);
    if (isPermanent(e)) {
      // No auto-retry: the same request would fail the same way. The next change()/flush() tries again.
      offline = false;
      refresh();
      return;
    }
    offline = true;
    attempt += 1;
    const delay = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** (attempt - 1));
    retryTimer = setT(() => {
      retryTimer = null;
      void send(false);
    }, delay);
    refresh();
  }

  function onConflictResponse(c: SaveConflict): void {
    // The server already holds our text (a PUT whose response was lost, then retried): not a
    // conflict. Adopt its rev; anything typed since goes out as a normal follow-up.
    if (c.current.markdown === current || c.current.markdown === sentText) {
      onSaved(c.current.markdown, c.current.rev, c.current.updatedAt);
      return;
    }
    conflict = c;
    offline = false;
    error = null;
    clearTimers();
    refresh();
    // During adopt() the server text is about to be replaced anyway: no conflict banner.
    if (!adopting) opts.onConflict?.(c, current);
  }

  /**
   * Page is going away while a PUT is in flight and newer text exists: send it now. The server
   * either applies it or stores it as a conflict version; both keep the text. Result ignored.
   */
  function fireKeepalive(): void {
    const text = current;
    if (text === firedText) return;
    firedText = text;
    try {
      const useKeepalive = bodyBytes(text) <= KEEPALIVE_MAX_BYTES;
      void api.saveDoc(docId, text, rev, { keepalive: useKeepalive }).catch(() => {});
    } catch {
      /* the draft is the safety net */
    }
  }

  // --- public API -------------------------------------------------------------------------

  function change(markdown: string): void {
    if (disposed || markdown === current) return;
    current = markdown;
    const t = now();
    lastChangeAt = t;
    if (isDirty()) {
      firstDirtyAt ??= t;
      writeDraft();
    } else {
      firstDirtyAt = null;
      if (inflight) {
        writeDraft();
      } else {
        enqueueClear(true);
        resetFailure();
      }
    }
    refresh();
    schedule();
  }

  function flush(flushOpts: { keepalive?: boolean } = {}): Promise<void> {
    const keepalive = flushOpts.keepalive ?? false;
    if (disposed || conflict) return Promise.resolve();
    if (inflight) {
      if (keepalive) {
        if (current !== sentText) fireKeepalive();
        return inflight;
      }
      return inflight.then(() => (isDirty() && !conflict ? send(keepalive) : undefined));
    }
    return send(keepalive);
  }

  async function resolve(choice: 'mine' | 'theirs'): Promise<string> {
    const c = conflict;
    if (!c || disposed) return current;
    conflict = null;
    rev = c.current.rev;
    acked = c.current.markdown;
    sentText = null;
    attempt = 0;
    // The other tab's text is what the server holds now (it may have changed the title).
    notifySaved({ markdown: c.current.markdown, rev: c.current.rev, updatedAt: c.current.updatedAt });
    if (choice === 'theirs') {
      current = acked;
      firstDirtyAt = null;
      enqueueClear(false);
      refresh();
      return current;
    }
    if (isDirty()) {
      writeDraft();
      await send(false);
    } else {
      enqueueClear(false);
      refresh();
    }
    return current;
  }

  async function adopt(server: { rev: number; markdown: string }): Promise<void> {
    // A PUT in flight was based on the old rev: let it settle (it may 409) before taking over.
    adopting = true;
    try {
      while (inflight && !disposed) await inflight.catch(() => undefined);
    } finally {
      adopting = false;
    }
    if (disposed) return;
    clearTimers();
    conflict = null;
    rev = server.rev;
    acked = server.markdown;
    current = server.markdown;
    sentText = null;
    firedText = null;
    firstDirtyAt = null;
    lastSavedAt = now();
    resetFailure();
    enqueueClear(false);
    refresh();
  }

  const onOnline = (): void => {
    if (disposed || conflict || inflight || !offline) return;
    if (retryTimer !== null) clearT(retryTimer);
    retryTimer = null;
    void send(false);
  };
  target?.addEventListener('online', onOnline);

  const sync: DocSync = {
    change,
    flush,
    resolve,
    adopt,
    getState: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    draftsSettled: () => idbTail,
    dispose() {
      disposed = true;
      clearTimers();
      target?.removeEventListener('online', onOnline);
      listeners.clear();
    },
  };

  if (opts.initialDraft !== undefined) sync.change(opts.initialDraft);
  return sync;
}

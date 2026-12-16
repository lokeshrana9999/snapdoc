// @vitest-environment node
/**
 * The run lifecycle (acceptance scenarios 6, 7, 10) without React or a DOM: a real EditorState with
 * the history and suggestion plugins, a stand-in view, and a `runAi` the test resolves by hand.
 */
import { AI_NO_CHANGE, type AiEvent, type AiRunRequest } from '@snapdoc/contracts';
import { Plugin } from '@tiptap/pm/state';
import { describe, expect, it, vi } from 'vitest';
import type { AiRunOutcome } from '../../ai';
import { MSG_STALE, MSG_UNSAFE } from './replacement';
import { INSERT_UNSAFE } from './insertion';
import { createReviewController, MSG_GENERIC, MSG_SIGN_IN, MSG_UNAVAILABLE, WRITING_SHAPES, type AiReviewState } from './reviewController';
import { aiSuggestionKey } from './suggestion';
import { atCaret, docOf, emptyParagraphBefore, fakeView, schema, select, selecting, toMd, type, undoOnce, viewOn, withPlugins, type FakeView } from './testing';

const MD = 'Intro paragraph here.\n\nThe quick brown fox jumps over the lazy dog.\n\nOutro paragraph here.\n';

interface Call {
  req: AiRunRequest;
  signal: AbortSignal;
  onEvent?(e: AiEvent): void;
  resolve(outcome: AiRunOutcome): void;
}

function setup(view: FakeView = viewOn(MD, 'brown fox')) {
  const calls: Call[] = [];
  const refreshStatus = vi.fn();
  const run = (req: AiRunRequest, opts: { signal: AbortSignal; onEvent?(e: AiEvent): void }) =>
    new Promise<AiRunOutcome>((resolve) => {
      calls.push({ req, signal: opts.signal, onEvent: opts.onEvent, resolve });
      // Like the real client: an abort settles the call as `canceled`.
      opts.signal.addEventListener('abort', () => resolve({ type: 'error', code: 'canceled' }), { once: true });
    });
  const controller = createReviewController({ host: { isDestroyed: false, view }, run, refreshStatus });
  const seen: AiReviewState[] = [];
  controller.subscribe((s) => seen.push(s));
  return { view, calls, refreshStatus, controller, seen };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const ok = (text: string): AiRunOutcome => ({ type: 'result', text, durationMs: 1200, model: 'haiku' });
const failure = (code: string): AiRunOutcome => ({ type: 'error', code } as AiRunOutcome);
const range = (view: FakeView) => aiSuggestionKey.getState(view.state)?.range ?? null;
const docEdits = (view: FakeView) => view.log.filter((tr) => tr.docChanged).length;

describe('writing review', () => {
  it('refuses a ready draft when the editor becomes read-only', async () => {
    const { view, controller, calls } = setup(fakeView(withPlugins(atCaret(docOf(''), 1))));
    controller.compose();
    controller.submit('Write');
    calls[0]?.resolve(ok('Safe text.'));
    await flush();
    expect(controller.getState().phase).toBe('ready');
    Object.assign(view, { editable: false });
    controller.accept();
    expect(docEdits(view)).toBe(0);
    expect(view.state.doc.textContent).toBe('');
  });

  it('captures without a POST, stops, retries the same body and edits the previous prompt', async () => {
    const { view, controller, calls } = setup(fakeView(withPlugins(atCaret(docOf(''), 1))));
    controller.compose();
    expect(controller.getState()).toMatchObject({ phase: 'compose', feature: 'write' });
    expect(range(view)).toMatchObject({ from: 1, to: 1 });
    controller.submit('  ');
    expect(calls).toHaveLength(0);
    controller.submit(' Draft a sign-in check ');
    expect(controller.getState()).toMatchObject({ phase: 'running', waiting: true });
    calls[0]?.onEvent?.({ type: 'meta', runId: 'one', provider: 'fake' });
    calls[0]?.onEvent?.({ type: 'delta', text: 'invalid preview' });
    controller.stop();
    expect(controller.getState()).toMatchObject({ phase: 'stopped' });
    expect(calls[0]?.signal.aborted).toBe(true);
    controller.retry();
    expect(calls[1]?.req).toEqual(calls[0]?.req);
    calls[1]?.resolve(ok('## Checked draft\n\n1. First\n2. Second'));
    await flush();
    expect(controller.getState()).toMatchObject({ phase: 'ready', prepared: { kind: 'write_blocks' } });
    expect(docEdits(view)).toBe(0);
    controller.editPrompt();
    expect(controller.getState()).toMatchObject({ phase: 'compose', instruction: 'Draft a sign-in check' });
    expect(calls).toHaveLength(2);
    controller.submit('Different draft');
    expect(calls[2]?.req).toMatchObject({ instruction: 'Different draft' });
  });

  it('says what Write here can add when the server rejects a reply, and keeps Edit prompt', async () => {
    const { controller, calls } = setup(fakeView(withPlugins(atCaret(docOf(''), 1))));
    controller.compose();
    controller.submit('codeblock with the above test commands');
    calls[0]?.resolve(failure('bad_output'));
    await flush();
    expect(controller.getState()).toMatchObject({
      phase: 'failed', message: `${INSERT_UNSAFE} ${WRITING_SHAPES.blocks}`, canRetry: true, canEdit: true,
    });
    expect(WRITING_SHAPES.blocks).toContain('not code blocks');
  });

  it('says a summary is one plain paragraph when the server rejects it', async () => {
    const { controller, calls } = setup(fakeView(withPlugins(emptyParagraphBefore(docOf('Open Settings.'), 0))));
    controller.compose();
    controller.chooseMode('summarize');
    controller.submit('');
    calls[0]?.resolve(failure('bad_output'));
    await flush();
    expect(controller.getState()).toMatchObject({ phase: 'failed', message: `${INSERT_UNSAFE} ${WRITING_SHAPES.summarize}` });
  });

  it('computes full context on summary choice and invalidates the composer on a document edit', () => {
    const { view, controller, calls } = setup(fakeView(withPlugins(emptyParagraphBefore(docOf('Open Settings.'), 0))));
    controller.compose();
    expect(controller.getState()).toMatchObject({ phase: 'compose', summaryPossible: true });
    controller.chooseMode('summarize');
    expect(controller.getState()).toMatchObject({ phase: 'compose', summary: { context: { prose: 'Open Settings.' } } });
    expect(calls).toEqual([]);
    type(view, 1, 'Local edit');
    expect(controller.getState()).toMatchObject({ phase: 'stale', message: 'Document changed. Draft closed.' });
    controller.submit('');
    expect(calls).toEqual([]);
    expect(view.focusCount).toBe(0);
  });
});

/** A plugin like Link's autolink: it appends a transaction to every document change. */
const appender = () =>
  new Plugin({
    appendTransaction(trs, _old, next) {
      if (!trs.some((tr) => tr.docChanged) || trs.some((tr) => tr.getMeta('appended'))) return null;
      return next.tr.addMark(1, 2, schema.marks.bold!.create()).setMeta('appended', true);
    },
  });

describe('review controller: starting', () => {
  it('captures the selection, highlights it and sends only the feature and the trimmed text', () => {
    const { controller, calls, view } = setup(viewOn(MD, ' brown fox '));
    controller.start('shorten');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.req).toEqual({ feature: 'shorten', selection: 'brown fox' });
    expect(controller.getState()).toMatchObject({ phase: 'running', feature: 'shorten' });
    expect(range(view)).not.toBeNull();
    expect(docEdits(view)).toBe(0);
  });

  it('an ineligible selection shows a message and starts nothing', () => {
    const { controller, calls, view } = setup(viewOn(MD, 'brown fox'));
    controller.start('steps');
    expect(calls).toHaveLength(0);
    expect(controller.getState()).toMatchObject({ phase: 'notice' });
    expect(range(view)).toBeNull();
  });

  it('streams deltas into a provisional preview', () => {
    const { controller, calls } = setup();
    controller.start('rewrite');
    calls[0]?.onEvent?.({ type: 'delta', text: 'red ' });
    calls[0]?.onEvent?.({ type: 'delta', text: 'fox' });
    expect(controller.getState()).toMatchObject({ phase: 'running', preview: 'red fox' });
  });
});

describe('review controller: results', () => {
  it('a valid result becomes a ready suggestion that has not touched the document', async () => {
    const { controller, calls, view } = setup();
    controller.start('rewrite');
    calls[0]?.resolve(ok('red fox'));
    await flush();
    const s = controller.getState();
    expect(s).toMatchObject({ phase: 'ready', original: 'brown fox', model: 'haiku', durationMs: 1200 });
    expect(docEdits(view)).toBe(0);
    expect(range(view)).not.toBeNull();
  });

  it('NO_CHANGE is unchanged; an unsafe answer is a failure that can be retried', async () => {
    const a = setup();
    a.controller.start('rewrite');
    a.calls[0]?.resolve(ok(AI_NO_CHANGE));
    await flush();
    expect(a.controller.getState().phase).toBe('unchanged');

    const b = setup();
    b.controller.start('rewrite');
    b.calls[0]?.resolve(ok('two\nlines'));
    await flush();
    expect(b.controller.getState()).toMatchObject({ phase: 'failed', message: MSG_UNSAFE, canRetry: true });
  });

  it('a late result from a retired run is dropped', async () => {
    const { controller, calls, view } = setup();
    controller.start('rewrite');
    controller.start('shorten'); // a new action retires the first run
    expect(calls[0]?.signal.aborted).toBe(true);
    calls[0]?.resolve(ok('SHOULD NOT SHOW'));
    await flush();
    expect(controller.getState()).toMatchObject({ phase: 'running', feature: 'shorten' });
    calls[1]?.resolve(ok('red fox'));
    await flush();
    expect(controller.getState()).toMatchObject({ phase: 'ready', feature: 'shorten' });
    expect(docEdits(view)).toBe(0);
  });

  it('deltas of a retired run are ignored', () => {
    const { controller, calls } = setup();
    controller.start('rewrite');
    controller.start('rewrite');
    calls[0]?.onEvent?.({ type: 'delta', text: 'stale' });
    expect(controller.getState()).toMatchObject({ phase: 'running', preview: '' });
  });

  it('cancel aborts the request, clears the highlight, edits nothing, and a late result does nothing', async () => {
    const { controller, calls, view } = setup();
    controller.start('rewrite');
    controller.dismiss();
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(controller.getState().phase).toBe('idle');
    expect(range(view)).toBeNull();
    calls[0]?.resolve(ok('red fox'));
    await flush();
    expect(controller.getState().phase).toBe('idle');
    expect(docEdits(view)).toBe(0);
    expect(view.focusCount).toBeGreaterThan(0);
  });

  it('a result for text the user already edited is never offered', async () => {
    // No suggestion plugin on this view, so only the identity check can catch it.
    const { controller, calls, view } = setup(fakeView(selecting(MD, 'brown fox')));
    controller.start('rewrite');
    type(view, 1, 'X');
    calls[0]?.resolve(ok('red fox'));
    await flush();
    expect(controller.getState()).toMatchObject({ phase: 'stale', message: MSG_STALE });
  });
});

describe('review controller: the document changes under a run', () => {
  it('typing during a run aborts it at once and reports the document changed', async () => {
    const { controller, calls, view } = setup();
    controller.start('rewrite');
    type(view, 1, 'X');
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(controller.getState()).toMatchObject({ phase: 'stale', message: MSG_STALE });
    calls[0]?.resolve(ok('red fox'));
    await flush();
    expect(controller.getState().phase).toBe('stale');
    expect(view.state.doc.textContent).toContain('XIntro');
    expect(view.state.doc.textContent).not.toContain('red fox');
  });

  it('is still reported when a plugin appends a transaction to the same dispatch (autolink)', async () => {
    const view = viewOn(MD, 'brown fox', [appender()]);
    const { controller, calls } = setup(view);
    controller.start('rewrite');
    type(view, 1, 'X');
    // Two transactions were applied for one dispatch, yet the run was retired.
    expect(view.state.doc.child(0).firstChild?.marks.map((m) => m.type.name)).toContain('bold');
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(controller.getState().phase).toBe('stale');
  });

  it('a staged suggestion goes stale on a document change and can no longer be accepted', async () => {
    const view = viewOn(MD, 'brown fox', [appender()]);
    const { controller, calls } = setup(view);
    controller.start('rewrite');
    calls[0]?.resolve(ok('red fox'));
    await flush();
    expect(controller.getState().phase).toBe('ready');
    const before = view.state.doc;
    type(view, 1, 'X');
    expect(controller.getState().phase).toBe('stale');
    const after = view.state.doc;
    controller.accept();
    expect(view.state.doc).toBe(after);
    expect(view.state.doc).not.toBe(before);
    expect(view.state.doc.textContent).not.toContain('red fox');
  });

  it('selection-only changes do not retire a run', () => {
    const { controller, view } = setup();
    controller.start('rewrite');
    select(view, 'quick');
    expect(controller.getState().phase).toBe('running');
    expect(range(view)).not.toBeNull();
  });

  it('retry after stale is refused and starts no request', async () => {
    const { controller, calls, view } = setup();
    controller.start('rewrite');
    calls[0]?.resolve(ok('red fox'));
    await flush();
    type(view, 1, 'X');
    expect(controller.getState().phase).toBe('stale');
    controller.retry();
    expect(calls).toHaveLength(1);
    expect(controller.getState().phase).toBe('stale');
  });

  it('retry refuses when the document changed without the plugin noticing', async () => {
    const { controller, calls, view } = setup(fakeView(selecting(MD, 'brown fox')));
    controller.start('rewrite');
    calls[0]?.resolve(failure('timeout'));
    await flush();
    expect(controller.getState()).toMatchObject({ phase: 'failed', canRetry: true });
    type(view, 1, 'X');
    controller.retry();
    expect(calls).toHaveLength(1);
    expect(controller.getState().phase).toBe('stale');
  });
});

describe('review controller: teardown', () => {
  it('dispose aborts the run, clears the highlight and ignores the late result', async () => {
    const { controller, calls, view, seen } = setup();
    controller.start('rewrite');
    const notified = seen.length;
    controller.dispose();
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(range(view)).toBeNull();
    calls[0]?.resolve(ok('red fox'));
    await flush();
    expect(seen).toHaveLength(notified);
    expect(controller.getState().phase).toBe('idle');
    expect(docEdits(view)).toBe(0);
  });

  it('dispose on a destroyed editor does nothing and does not throw', () => {
    const view = viewOn(MD, 'brown fox');
    let destroyed = false;
    const calls: Call[] = [];
    const controller = createReviewController({
      host: {
        get isDestroyed() {
          return destroyed;
        },
        view,
      },
      run: (req, opts) =>
        new Promise<AiRunOutcome>((resolve) => {
          calls.push({ req, signal: opts.signal, resolve });
        }),
      refreshStatus: () => undefined,
    });
    controller.start('rewrite');
    destroyed = true;
    expect(() => controller.dispose()).not.toThrow();
    expect(calls[0]?.signal.aborted).toBe(true);
  });

  it('the controller is reusable after dispose (React strict mode re-runs effects)', () => {
    const { controller, calls } = setup();
    controller.dispose();
    controller.start('rewrite');
    expect(calls).toHaveLength(1);
    expect(controller.getState().phase).toBe('running');
  });
});

describe('review controller: errors', () => {
  it.each([
    ['not_logged_in', MSG_SIGN_IN, false, true],
    ['not_installed', MSG_UNAVAILABLE, false, true],
    ['unavailable', MSG_UNAVAILABLE, false, true],
    ['timeout', 'Claude took too long. Try again.', true, false],
    ['busy', 'AI is busy. Try again in a moment.', true, false],
    ['rate_limited', 'AI limit reached. Try later.', true, false],
    ['interrupted', 'The response was interrupted. Try again.', true, false],
    ['agent_failed', MSG_GENERIC, true, false],
    ['http_error', MSG_GENERIC, true, false],
    ['demo_unmatched', 'This demo only knows its recorded example. Copy it from the AI demo chip.', false, false],
    ['bad_output', MSG_UNSAFE, true, false],
  ])('%s: message, retry and chip refresh', async (code, message, canRetry, refreshes) => {
    const { controller, calls, refreshStatus } = setup();
    controller.start('rewrite');
    calls[0]?.resolve(failure(code));
    await flush();
    expect(controller.getState()).toMatchObject({ phase: 'failed', message, canRetry });
    expect(refreshStatus).toHaveBeenCalledTimes(refreshes ? 1 : 0);
  });

  it('a canceled outcome from the server closes quietly', async () => {
    const { controller, calls } = setup();
    controller.start('rewrite');
    calls[0]?.resolve(failure('canceled'));
    await flush();
    expect(controller.getState().phase).toBe('idle');
  });

  it('retry after a failure is a fresh run and leaves focus for the card to manage', async () => {
    const { controller, calls, view } = setup();
    controller.start('rewrite');
    calls[0]?.resolve(failure('timeout'));
    await flush();
    const focused = view.focusCount;
    controller.retry();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.signal).not.toBe(calls[0]?.signal);
    expect(controller.getState()).toMatchObject({ phase: 'running', preview: '' });
    expect(view.focusCount).toBe(focused);
  });
});

describe('review controller: accept and discard', () => {
  it('accept makes one document change, restores focus and leaves one undo step', async () => {
    const { controller, calls, view } = setup();
    const original = toMd(view.state.doc);
    controller.start('rewrite');
    calls[0]?.resolve(ok('red fox'));
    await flush();
    controller.accept();
    expect(controller.getState().phase).toBe('idle');
    expect(docEdits(view)).toBe(1);
    expect(toMd(view.state.doc)).toBe(original.replace('brown fox', 'red fox'));
    expect(range(view)).toBeNull();
    expect(view.focusCount).toBeGreaterThan(0);
    expect(undoOnce(view)).toBe(true);
    expect(toMd(view.state.doc)).toBe(original);
  });

  it('discard of a staged suggestion makes zero document edits and clears the highlight', async () => {
    const { controller, calls, view } = setup();
    controller.start('rewrite');
    calls[0]?.resolve(ok('red fox'));
    await flush();
    controller.dismiss();
    expect(docEdits(view)).toBe(0);
    expect(range(view)).toBeNull();
    expect(controller.getState().phase).toBe('idle');
  });

  it('accept does nothing before a result is ready', () => {
    const { controller, view } = setup();
    controller.start('rewrite');
    controller.accept();
    expect(docEdits(view)).toBe(0);
    expect(controller.getState().phase).toBe('running');
  });

  it('if applying throws, a failure is shown instead of a stuck ready card', async () => {
    const { controller, calls, view } = setup();
    controller.start('rewrite');
    calls[0]?.resolve(ok('red fox'));
    await flush();
    const dispatch = view.dispatch.bind(view);
    view.dispatch = () => {
      throw new Error('boom');
    };
    controller.accept();
    view.dispatch = dispatch;
    expect(controller.getState()).toMatchObject({ phase: 'failed', message: MSG_UNSAFE, canRetry: false });
  });

  it('a notice goes away when the document is edited', () => {
    const { controller } = setup();
    controller.start('steps');
    expect(controller.getState().phase).toBe('notice');
    controller.noteEdit();
    expect(controller.getState().phase).toBe('idle');
  });
});

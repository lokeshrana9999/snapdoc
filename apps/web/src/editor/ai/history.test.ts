// @vitest-environment node
/**
 * Applying an accepted suggestion and undoing it, against the editor's real history plugin
 * (prosemirror-history via StarterKit's UndoRedo) and the suggestion plugin, without a DOM.
 */
import { describe, expect, it } from 'vitest';
import { applyInsertion, prepareInsertion } from './insertion';
import { applyReplacement, buildReplacementTransaction, prepareReplacement, type Prepared } from './replacement';
import { captureSelection, type Captured } from './selection';
import { aiSuggestionKey } from './suggestion';
import { atCaret, docOf, fakeView, rangeOf, redoOnce, select, toMd, type, undoOnce, viewOn, withPlugins, type FakeView } from './testing';
import { captureWritingSite } from './writingContext';

describe('writing insertion history', () => {
  function accept(view: FakeView, answer: string) {
    const site = captureWritingSite(view.state);
    if (!site) throw new Error('Expected a writing site');
    const prepared = prepareInsertion(view.state, site, site.mode, answer);
    if ('invalid' in prepared) throw new Error(prepared.invalid);
    expect(applyInsertion(view, prepared)).toBe(true);
  }

  it('keeps earlier prose and removes the slash query from undo and redo', () => {
    const view = fakeView(withPlugins(atCaret(docOf('Select  now.'), 8)));
    type(view, 1, 'Please ');
    const from = rangeOf(view.state.doc, 'Select ')[1];
    type(view, from, '/ai');
    view.dispatch(view.state.tr.delete(from, from + 3).setMeta('addToHistory', false));
    accept(view, 'Sign in');
    expect(view.state.doc.textContent).toBe('Please Select Sign in now.');
    expect(undoOnce(view)).toBe(true);
    expect(view.state.doc.textContent).toBe('Please Select  now.');
    expect(redoOnce(view)).toBe(true);
    expect(view.state.doc.textContent).toBe('Please Select Sign in now.');
  });

  it('groups a heading and list together and separates typing immediately after accept', () => {
    const view = fakeView(withPlugins(atCaret(docOf(''), 1)));
    type(view, 1, '/ai');
    view.dispatch(view.state.tr.delete(1, 4).setMeta('addToHistory', false));
    const answer = '## Verify access\n\n1. Open Settings.\n2. Select Sign in.';
    accept(view, answer);
    type(view, view.state.selection.from, 'X');
    expect(undoOnce(view)).toBe(true);
    expect(toMd(view.state.doc)).toBe(answer + '\n');
    expect(undoOnce(view)).toBe(true);
    expect(view.state.doc.childCount).toBe(1);
    expect(view.state.doc.firstChild?.content.size).toBe(0);
    expect(redoOnce(view)).toBe(true);
    expect(toMd(view.state.doc)).toBe(answer + '\n');
  });
});

const CANON = 'Intro paragraph here.\n\nThe quick brown fox jumps over the lazy dog.\n\nOutro paragraph here.\n';

function capture(view: FakeView, feature: Captured['feature']): Captured {
  const c = captureSelection(view.state, feature);
  if ('ineligible' in c) throw new Error(c.ineligible);
  return c;
}

function prepared(view: FakeView, c: Captured, answer: string): Prepared {
  const result = prepareReplacement(view.state, c, answer);
  if ('invalid' in result || 'unchanged' in result) throw new Error(`expected a replacement, got ${JSON.stringify(result)}`);
  return result;
}

describe('applyReplacement', () => {
  it('refuses when the document is no longer the captured one, changing nothing', () => {
    const view = viewOn(CANON, 'brown fox');
    const c = capture(view, 'rewrite');
    const p = prepared(view, c, 'red fox');
    type(view, 1, 'X');
    const before = view.state.doc;
    const count = view.log.length;
    expect(applyReplacement(view, p, c)).toBe(false);
    expect(view.state.doc).toBe(before);
    expect(view.log).toHaveLength(count);
  });

  it('dispatches one document-changing transaction, then one empty history-closing one', () => {
    const view = viewOn(CANON, 'brown fox');
    const c = capture(view, 'rewrite');
    expect(applyReplacement(view, prepared(view, c, 'red fox'), c)).toBe(true);
    expect(view.log).toHaveLength(2);
    expect(view.log[0]?.docChanged).toBe(true);
    expect(view.log[0]?.steps).toHaveLength(1);
    expect(view.log[1]?.docChanged).toBe(false);
    expect(view.log[1]?.getMeta('addToHistory')).toBe(false);
    expect(view.state.doc.textContent).toBe('Intro paragraph here.The quick red fox jumps over the lazy dog.Outro paragraph here.');
  });

  it('selects the new text after an inline accept', () => {
    const view = viewOn(CANON, 'brown fox');
    const c = capture(view, 'rewrite');
    applyReplacement(view, prepared(view, c, 'red fox'), c);
    const { from, to } = view.state.selection;
    expect(view.state.doc.textBetween(from, to)).toBe('red fox');
  });

  it("marks the transaction as the plugin's own acceptance: the decoration clears and nothing is reported stale", () => {
    const view = viewOn(CANON, 'brown fox');
    const c = capture(view, 'rewrite');
    view.dispatch(view.state.tr.setMeta(aiSuggestionKey, { type: 'set', runId: 'r1', from: c.from, to: c.to }));
    expect(aiSuggestionKey.getState(view.state)?.range).toMatchObject({ runId: 'r1' });
    const tr = buildReplacementTransaction(view.state, prepared(view, c, 'red fox'));
    expect(tr.getMeta(aiSuggestionKey)).toEqual({ type: 'accept' });
    view.dispatch(tr);
    expect(aiSuggestionKey.getState(view.state)).toEqual({ range: null, stale: null });
  });

  it('a foreign document change makes the range stale (sticky until the next set); selection changes do not', () => {
    const view = viewOn(CANON, 'brown fox');
    const c = capture(view, 'rewrite');
    view.dispatch(view.state.tr.setMeta(aiSuggestionKey, { type: 'set', runId: 'r1', from: c.from, to: c.to }));
    select(view, 'quick');
    expect(aiSuggestionKey.getState(view.state)?.range).toMatchObject({ runId: 'r1' });
    type(view, 1, 'X');
    expect(aiSuggestionKey.getState(view.state)?.range).toBeNull();
    expect(aiSuggestionKey.getState(view.state)?.stale).toMatchObject({ runId: 'r1' });
    type(view, 1, 'Y');
    expect(aiSuggestionKey.getState(view.state)?.stale).toMatchObject({ runId: 'r1' });
    view.dispatch(view.state.tr.setMeta(aiSuggestionKey, { type: 'clear' }));
    expect(aiSuggestionKey.getState(view.state)).toEqual({ range: null, stale: null });
  });

  it('the replacement transaction opts out of autolinking (the preview showed plain text)', () => {
    const view = viewOn(CANON, 'brown fox');
    const c = capture(view, 'rewrite');
    const tr = buildReplacementTransaction(view.state, prepared(view, c, 'red fox'));
    expect(tr.getMeta('preventAutolink')).toBe(true);
  });

  it('one undo reverts exactly the AI replacement; typing before and after undoes separately', () => {
    const view = viewOn(CANON, 'brown fox');
    const original = view.state.doc;
    // Type right before the range: adjacent and inside prosemirror-history's 500 ms grouping window.
    type(view, rangeOf(view.state.doc, 'brown fox')[0], 'Z');
    select(view, 'brown fox');
    const c = capture(view, 'rewrite');
    expect(applyReplacement(view, prepared(view, c, 'red fox'), c)).toBe(true);
    // Type straight after the replacement: adjacent and inside the same window.
    const [, end] = rangeOf(view.state.doc, 'red fox');
    type(view, end, '!');
    expect(view.state.doc.child(1).textContent).toBe('The quick Zred fox! jumps over the lazy dog.');

    expect(undoOnce(view)).toBe(true); // 1: only the "!"
    expect(view.state.doc.child(1).textContent).toBe('The quick Zred fox jumps over the lazy dog.');

    expect(undoOnce(view)).toBe(true); // 2: only the AI replacement
    expect(view.state.doc.child(1).textContent).toBe('The quick Zbrown fox jumps over the lazy dog.');

    expect(undoOnce(view)).toBe(true); // 3: the earlier typing
    expect(view.state.doc.eq(original)).toBe(true);
    expect(toMd(view.state.doc)).toBe(CANON);
  });

  it('control: without the empty closing transaction, the next typing joins the AI undo step', () => {
    const view = viewOn(CANON, 'brown fox');
    const c = capture(view, 'rewrite');
    view.dispatch(buildReplacementTransaction(view.state, prepared(view, c, 'red fox')));
    const [, end] = rangeOf(view.state.doc, 'red fox');
    type(view, end, '!');
    undoOnce(view);
    // Both are gone in one undo, which is what the isolating transaction prevents.
    expect(view.state.doc.child(1).textContent).toBe('The quick brown fox jumps over the lazy dog.');
  });

  it('control: without closeHistory on the replacement, earlier typing joins the AI undo step', () => {
    const view = viewOn(CANON, 'brown fox');
    type(view, rangeOf(view.state.doc, 'brown fox')[0], 'Z');
    select(view, 'brown fox');
    const c = capture(view, 'rewrite');
    const tr = view.state.tr.replaceWith(c.from, c.to, prepared(view, c, 'red fox').node);
    view.dispatch(tr);
    undoOnce(view);
    expect(view.state.doc.child(1).textContent).toBe('The quick brown fox jumps over the lazy dog.');
  });

  it('an immediate undo of an accepted AI edit restores the exact markdown bytes', () => {
    const view = viewOn(CANON, 'brown fox');
    const c = capture(view, 'rewrite');
    applyReplacement(view, prepared(view, c, 'red fox'), c);
    expect(toMd(view.state.doc)).toBe(CANON.replace('brown fox', 'red fox'));
    expect(undoOnce(view)).toBe(true);
    expect(toMd(view.state.doc)).toBe(CANON);
    expect(undoOnce(view)).toBe(false);
  });

  it('undo does not leave a suggestion range behind', () => {
    const view = viewOn(CANON, 'brown fox');
    const c = capture(view, 'rewrite');
    view.dispatch(view.state.tr.setMeta(aiSuggestionKey, { type: 'set', runId: 'r1', from: c.from, to: c.to }));
    applyReplacement(view, prepared(view, c, 'red fox'), c);
    undoOnce(view);
    expect(aiSuggestionKey.getState(view.state)?.range).toBeNull();
  });

  it('bold text keeps its bold mark through accept and undo', () => {
    const md = 'Say **hello brave world** today.\n';
    const view = viewOn(md, 'brave');
    const c = capture(view, 'fix_grammar');
    applyReplacement(view, prepared(view, c, 'bold'), c);
    expect(toMd(view.state.doc)).toBe('Say **hello bold world** today.\n');
    undoOnce(view);
    expect(toMd(view.state.doc)).toBe(md);
  });
});

describe('applyReplacement: Turn into steps', () => {
  const PARA = 'Open Settings, enable single sign-on, and save your changes.';
  const MD = `Intro paragraph here.\n\n${PARA}\n\nClosing paragraph here.\n`;
  const ANSWER = 'Open Settings.\nEnable single sign-on.\nSave your changes.';

  it('replaces only the paragraph with a native list; one undo restores the exact original bytes', () => {
    const view = viewOn(MD, PARA);
    const c = capture(view, 'steps');
    expect(applyReplacement(view, prepared(view, c, ANSWER), c)).toBe(true);
    expect(view.state.doc.childCount).toBe(3);
    expect(view.state.doc.child(1).type.name).toBe('orderedList');
    expect(toMd(view.state.doc)).toBe(
      'Intro paragraph here.\n\n1. Open Settings.\n2. Enable single sign-on.\n3. Save your changes.\n\nClosing paragraph here.\n',
    );
    expect(undoOnce(view)).toBe(true);
    expect(toMd(view.state.doc)).toBe(MD);
  });

  it('editing a step afterwards is its own undo step: Undo, Undo restores the prose', () => {
    const view = viewOn(MD, PARA);
    const c = capture(view, 'steps');
    applyReplacement(view, prepared(view, c, ANSWER), c);
    const [, end] = rangeOf(view.state.doc, 'Enable single sign-on.');
    type(view, end, ' Now.');
    expect(view.state.doc.child(1).child(1).textContent).toBe('Enable single sign-on. Now.');
    undoOnce(view);
    expect(view.state.doc.child(1).child(1).textContent).toBe('Enable single sign-on.');
    expect(view.state.doc.child(1).type.name).toBe('orderedList');
    undoOnce(view);
    expect(toMd(view.state.doc)).toBe(MD);
  });

  it('the cursor lands in the last step after accept', () => {
    const view = viewOn(MD, PARA);
    const c = capture(view, 'steps');
    applyReplacement(view, prepared(view, c, ANSWER), c);
    expect(view.state.selection.$from.parent.textContent).toBe('Save your changes.');
  });
});

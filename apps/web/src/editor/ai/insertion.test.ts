// @vitest-environment node
import { Schema } from '@tiptap/pm/model';
import { describe, expect, it, vi } from 'vitest';
import { applyInsertion, INSERT_STALE, INSERT_UNSAFE, prepareInsertion, prepareInsertionAsync } from './insertion';
import { atCaret, docOf, emptyParagraphBefore, fakeView, rangeOf, toMd, withPlugins } from './testing';
import { captureWritingSite } from './writingContext';

function capture(state: Parameters<typeof captureWritingSite>[0]) {
  const site = captureWritingSite(state);
  if (!site) throw new Error('Expected an insertion site');
  return site;
}

describe('safe insertion', () => {
  it.each(['silent', 'error', 'messageerror', 'post'])('fails closed and releases a %s worker', async (failure) => {
    const state = atCaret(docOf(''), 1);
    const terminate = vi.fn();
    vi.useFakeTimers();
    vi.stubGlobal('Worker', class {
      terminate = terminate;
      onerror?: () => void;
      onmessageerror?: () => void;
      postMessage() {
        if (failure === 'post') throw new Error('clone failed');
        if (failure === 'error') this.onerror?.();
        if (failure === 'messageerror') this.onmessageerror?.();
      }
    });
    try {
      const pending = prepareInsertionAsync(state, capture(state), 'blocks', 'Safe text.', new AbortController().signal);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await pending).toEqual({ invalid: INSERT_UNSAFE });
      expect(terminate).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ['Select|now.', 'Sign in', 'Select Sign in now.'],
    ['Select | now.', 'Sign in', 'Select Sign in now.'],
    ['Select (|).', 'Sign in', 'Select (Sign in).'],
    ['Séléct|設定.', '項目', 'Séléct 項目 設定.'],
  ])('inserts a literal seam for %s', (line, answer, expected) => {
    const doc = docOf(line.replace('|', ''));
    const view = fakeView(atCaret(doc, line.indexOf('|') + 1));
    const prepared = prepareInsertion(view.state, capture(view.state), 'inline', answer);
    if ('invalid' in prepared || prepared.kind !== 'write_inline') throw new Error('Expected inline insertion');
    expect(prepared.before + prepared.inserted + prepared.after).toBe(expected);
    expect(applyInsertion(view, prepared)).toBe(true);
    expect(view.state.doc.textContent).toBe(expected);
    expect(view.state.selection.from).toBe(prepared.from + prepared.inserted.length);
    expect(view.state.selection.empty).toBe(true);
  });

  it('rejects a junction that becomes Markdown syntax', () => {
    const state = atCaret(docOf('\\*choice'), 8);
    expect(prepareInsertion(state, capture(state), 'inline', '*')).toEqual({ invalid: INSERT_UNSAFE });
  });

  it('preserves neighboring marks, image and flow nodes when replacing an empty paragraph', () => {
    const doc = docOf('**Before**\n\n![Preview](images/test.png)\n\n```snapdoc-flow\n{"type":"snapdoc-flow","version":1}\n```\n\n_After_');
    const state = emptyParagraphBefore(doc, 2);
    const view = fakeView(withPlugins(state));
    const prepared = prepareInsertion(state, capture(state), 'blocks', '## Verify access\n\n1. Open Settings.\n2. Select Sign in.');
    if ('invalid' in prepared) throw new Error(prepared.invalid);
    expect(applyInsertion(view, prepared)).toBe(true);
    const next = view.state.doc;
    expect(next.child(0)).toBe(doc.child(0));
    expect(next.child(1)).toBe(doc.child(1));
    expect(next.child(4)).toBe(doc.child(2));
    expect(next.child(5)).toBe(doc.child(3));
    expect(next.child(3).type.name).toBe('orderedList');
    expect(view.state.selection.$from.parent.textContent).toBe('Select Sign in.');
    expect(toMd(next)).toContain('## Verify access\n\n1. Open Settings.\n2. Select Sign in.');
  });

  it('rejects edge lists next to another list and blank nodes that would disappear on reload', () => {
    const original = docOf('1. Existing');
    for (const index of [0, 1]) {
      const state = emptyParagraphBefore(original, index);
      expect(prepareInsertion(state, capture(state), 'blocks', '- New one\n- New two')).toEqual({ invalid: INSERT_UNSAFE });
    }
    const state = emptyParagraphBefore(docOf(''), 0);
    expect(prepareInsertion(state, capture(state), 'blocks', 'A paragraph.')).toEqual({ invalid: INSERT_UNSAFE });
  });

  it('rejects nodes unavailable in the installed schema', () => {
    const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: {} } });
    const doc = schema.node('doc', null, [schema.node('paragraph')]);
    const state = atCaret(doc, 1);
    expect(prepareInsertion(state, capture(state), 'blocks', '## Verify access')).toEqual({ invalid: INSERT_UNSAFE });
  });

  it('keeps a summary above existing prose and refuses changed document identity at preparation and accept', () => {
    const state = emptyParagraphBefore(docOf('Open Settings. Select Sign in.'), 0);
    const site = capture(state);
    const prepared = prepareInsertion(state, site, 'summarize', 'Users sign in from Settings.');
    if ('invalid' in prepared) throw new Error(prepared.invalid);
    const view = fakeView(state);
    expect(applyInsertion(view, prepared)).toBe(true);
    expect(toMd(view.state.doc)).toBe('Users sign in from Settings.\n\nOpen Settings. Select Sign in.\n');
    expect(prepareInsertion(view.state, site, 'summarize', 'A summary.')).toEqual({ invalid: INSERT_STALE });
    const doc = docOf('Select  now.');
    const inline = atCaret(doc, rangeOf(doc, 'Select ')[1]);
    const suggestion = prepareInsertion(inline, capture(inline), 'inline', 'Sign in');
    if ('invalid' in suggestion) throw new Error(suggestion.invalid);
    const changed = fakeView(inline.apply(inline.tr.insertText('X')));
    expect(applyInsertion(changed, suggestion)).toBe(false);
    expect(changed.log).toEqual([]);
  });
});

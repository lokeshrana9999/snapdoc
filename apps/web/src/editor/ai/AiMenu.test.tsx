// @vitest-environment node
/** The AI menu does no eligibility work while it is closed (no DOM: server render + plain state). */
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Editor } from '@tiptap/core';
import * as selection from './selection';
import { AiMenu, eligibilityReasons, invocationMode } from './AiMenu';
import { docOf, selecting } from './testing';
import { EditorState } from '@tiptap/pm/state';

describe('AiMenu eligibility', () => {
  it('reads no editor state and runs no eligibility check while closed', () => {
    const spy = vi.spyOn(selection, 'ineligibleReason');
    let reads = 0;
    const editor = {
      get state(): never {
        reads++;
        throw new Error('the closed menu must not read the editor state');
      },
      on: () => undefined,
      off: () => undefined,
    } as unknown as Editor;
    const html = renderToStaticMarkup(<AiMenu editor={editor} onRun={() => undefined} onCompose={() => undefined} focusCard={() => false} />);
    expect(html).toContain('data-testid="ai-button"');
    expect(html).not.toContain('role="menu"');
    expect(reads).toBe(0);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('routes a caret to writing and a text selection to the same four actions', () => {
    expect(invocationMode(EditorState.create({ doc: docOf('Open Settings.') }))).toBe('write');
    expect(invocationMode(selecting('Open Settings.', 'Settings'))).toBe('transform');
  });

  it('gives the same reasons as the four per-action checks, disabled items included', () => {
    const states: EditorState[] = [
      EditorState.create({ doc: docOf('Click the button to save the file.\n') }),
      selecting('Click the button to save the file.\n', 'button to save'),
      selecting('Click the button to save the file.\n', 'Click the button to save the file.'),
      selecting('A **bold** word and plain text.\n', 'bold word'),
    ];
    for (const state of states) {
      expect(eligibilityReasons(state)).toEqual({
        rewrite: selection.ineligibleReason(state, 'rewrite'),
        shorten: selection.ineligibleReason(state, 'shorten'),
        fix_grammar: selection.ineligibleReason(state, 'fix_grammar'),
        steps: selection.ineligibleReason(state, 'steps'),
      });
    }
    // A caret: every action is disabled with a reason; a whole plain paragraph: all four are offered.
    expect(Object.values(eligibilityReasons(states[0]!)).every((r) => typeof r === 'string')).toBe(true);
    expect(Object.values(eligibilityReasons(states[2]!))).toEqual([null, null, null, null]);
  });
});

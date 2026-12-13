// @vitest-environment node
import { AI_INPUT_CAP } from '@snapdoc/contracts';
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import {
  captureSelection,
  ineligibleReason,
  MSG_ONE_BLOCK,
  MSG_STEPS_NEIGHBOUR,
  MSG_STEPS_PLAIN,
  MSG_STEPS_SHAPE,
  MSG_TABLE,
  MSG_UNSUPPORTED,
  type Captured,
} from './selection';
import { docOf, rangeOf, selecting, selectingBetween } from './testing';
import { captureWritingSite } from './writingContext';

it('keeps a caret and an explicit transform selection mutually exclusive', () => {
  const selected = selecting('Choose Settings.', 'Settings');
  expect(captureWritingSite(selected)).toBeNull();
  expect('text' in captureSelection(selected, 'rewrite')).toBe(true);
  const caret = selected.apply(selected.tr.setSelection(TextSelection.create(selected.doc, selected.selection.from)));
  expect(captureWritingSite(caret)?.mode).toBe('inline');
  expect('ineligible' in captureSelection(caret, 'rewrite')).toBe(true);
});

function ok(result: ReturnType<typeof captureSelection>): Captured {
  if ('ineligible' in result) throw new Error(`expected eligible, got: ${result.ineligible}`);
  return result;
}

const PROSE = 'The quick brown fox jumps over the lazy dog.\n';

describe('captureSelection: inline features', () => {
  it('captures a partial selection in the middle of a sentence', () => {
    const state = selecting(PROSE, 'brown fox jumps');
    const c = ok(captureSelection(state, 'rewrite'));
    expect(c.text).toBe('brown fox jumps');
    expect(c.leading).toBe('');
    expect(c.trailing).toBe('');
    expect(c.marks).toEqual([]);
    expect(state.doc.textBetween(c.from, c.to)).toBe('brown fox jumps');
    expect(c.doc).toBe(state.doc);
  });

  it('works for all three inline features', () => {
    const state = selecting(PROSE, 'quick brown');
    for (const feature of ['rewrite', 'shorten', 'fix_grammar'] as const) {
      expect(ok(captureSelection(state, feature)).feature).toBe(feature);
    }
  });

  it('captures leading and trailing whitespace separately from the text', () => {
    const state = selecting(PROSE, ' brown fox ');
    const c = ok(captureSelection(state, 'shorten'));
    expect(c.leading).toBe(' ');
    expect(c.trailing).toBe(' ');
    expect(c.text).toBe('brown fox');
    expect(state.doc.textBetween(c.from, c.to)).toBe(' brown fox ');
  });

  it('keeps one uniform set of bold marks', () => {
    const state = selecting('Say **hello brave world** today.\n', 'brave');
    const c = ok(captureSelection(state, 'fix_grammar'));
    expect(c.marks.map((m) => m.type.name)).toEqual(['bold']);
  });

  it('accepts bold plus italic together', () => {
    const state = selecting('Say ***hello brave world*** today.\n', 'brave');
    expect(ok(captureSelection(state, 'rewrite')).marks.map((m) => m.type.name)).toEqual(['bold', 'italic']);
  });

  it('encodes a selection that mixes marked and plain text', () => {
    const state = selecting('Say **hello** world today.\n', 'hello world');
    expect(ok(captureSelection(state, 'rewrite')).encoded).toContain('⟪m1⟫');
  });

  it('encodes two different mark sets (bold then italic)', () => {
    const state = selecting('Say **bold** *ital* today.\n', 'bold ital');
    expect(ok(captureSelection(state, 'rewrite')).encoded).toContain('⟪m1⟫');
  });

  it('keeps links and inline code but rejects images', () => {
    expect(ok(captureSelection(selecting('See [the docs](https://example.com) now.\n', 'the docs'), 'rewrite')).marks[0]?.type.name).toBe('link');
    expect(ok(captureSelection(selecting('Run `npm test` now.\n', 'npm test'), 'rewrite')).marks[0]?.type.name).toBe('code');
    const withImage = selectingBetween('Look at ![alt](a.png) this here.\n', 'Look', 'here');
    expect(captureSelection(withImage, 'rewrite')).toEqual({ ineligible: MSG_UNSUPPORTED });
  });

  it('allows a heading', () => {
    const state = selecting('# Quarterly planning notes\n', 'planning');
    const c = ok(captureSelection(state, 'rewrite'));
    expect(c.text).toBe('planning');
  });

  it('allows a paragraph inside an ordinary list item', () => {
    const state = selecting('- first item text\n- second\n', 'item text');
    expect(ok(captureSelection(state, 'rewrite')).text).toBe('item text');
  });

  it('rejects a table cell', () => {
    const state = selecting('| a | b |\n| - | - |\n| cell one | two |\n', 'cell one');
    expect(captureSelection(state, 'rewrite')).toEqual({ ineligible: MSG_TABLE });
  });

  it('rejects code blocks', () => {
    const state = selecting('```js\nconst answer = 42;\n```\n', 'answer');
    expect('ineligible' in captureSelection(state, 'rewrite')).toBe(true);
  });

  it('excludes a selected trailing paragraph break without extending the edit', () => {
    const doc = docOf('Check **total**.\n\nKeep this.');
    const state = EditorState.create({doc, selection: TextSelection.create(doc, 1, doc.firstChild!.nodeSize + 1)});
    const c = ok(captureSelection(state, 'rewrite'));
    expect(c.text).toBe('Check total.');
    expect(c.to).toBe(doc.firstChild!.nodeSize - 1);
  });

  it('rejects a selection across blocks', () => {
    const state = selectingBetween('first paragraph\n\nsecond paragraph\n', 'paragraph', 'second');
    expect(captureSelection(state, 'rewrite')).toEqual({ ineligible: MSG_ONE_BLOCK });
  });

  it('rejects an empty selection, a node selection and a whitespace-only selection', () => {
    const doc = docOf(PROSE);
    const caret = EditorState.create({ doc, selection: TextSelection.create(doc, 5) });
    expect('ineligible' in captureSelection(caret, 'rewrite')).toBe(true);
    const node = EditorState.create({ doc, selection: NodeSelection.create(doc, 0) });
    expect('ineligible' in captureSelection(node, 'rewrite')).toBe(true);
    expect('ineligible' in captureSelection(selecting('one two\n', ' '), 'rewrite')).toBe(true);
  });

  it('rejects a selection over the input cap', () => {
    const long = 'word '.repeat(AI_INPUT_CAP.rewrite / 5 + 10).trim();
    const state = selecting(`${long}\n`, long);
    expect('ineligible' in captureSelection(state, 'rewrite')).toBe(true);
  });

  it('ineligibleReason is null for an eligible selection and the message otherwise', () => {
    const state = selecting(PROSE, 'quick');
    expect(ineligibleReason(state, 'rewrite')).toBeNull();
    expect(ineligibleReason(state, 'steps')).toBe(MSG_STEPS_SHAPE);
  });
});

describe('captureSelection: steps', () => {
  const PARA = 'Open Settings and select Security. Enable single sign-on and save.';

  it('accepts exactly the whole inline content of a top-level paragraph', () => {
    const state = selecting(`Intro line.\n\n${PARA}\n\nOutro line.\n`, PARA);
    const c = ok(captureSelection(state, 'steps'));
    expect(c.text).toBe(PARA);
    expect(c.paragraphFrom).toBeDefined();
    expect(state.doc.nodeAt(c.paragraphFrom as number)?.type.name).toBe('paragraph');
    expect(c.paragraphFrom).toBe(state.doc.child(0).nodeSize);
    expect(c.paragraphTo).toBe(state.doc.child(0).nodeSize + state.doc.child(1).nodeSize);
    expect(c.marks).toEqual([]);
  });

  it('rejects a partial selection one character short on either side', () => {
    expect(captureSelection(selecting(`${PARA}\n`, PARA.slice(1)), 'steps')).toEqual({ ineligible: MSG_STEPS_SHAPE });
    expect(captureSelection(selecting(`${PARA}\n`, PARA.slice(0, -1)), 'steps')).toEqual({ ineligible: MSG_STEPS_SHAPE });
  });

  it('rejects a selection spanning two paragraphs', () => {
    const state = selectingBetween('one two three\n\nfour five six\n', 'one', 'six');
    expect(captureSelection(state, 'steps')).toEqual({ ineligible: MSG_STEPS_SHAPE });
  });

  it('rejects a paragraph in a list item, in a quote and a heading', () => {
    expect(captureSelection(selecting('- do the first thing now\n', 'do the first thing now'), 'steps')).toEqual({ ineligible: MSG_STEPS_SHAPE });
    expect(captureSelection(selecting('> do the first thing now\n', 'do the first thing now'), 'steps')).toEqual({ ineligible: MSG_STEPS_SHAPE });
    expect('ineligible' in captureSelection(selecting('# do the first thing now\n', 'do the first thing now'), 'steps')).toBe(true);
  });

  it('rejects formatted or link-bearing paragraphs', () => {
    expect(captureSelection(selecting('**do this** then that\n', 'do this then that'), 'steps')).toEqual({ ineligible: MSG_STEPS_PLAIN });
    expect(captureSelection(selecting('**do this and that**\n', 'do this and that'), 'steps')).toEqual({ ineligible: MSG_STEPS_PLAIN });
    expect(captureSelection(selecting('see [docs](https://x.test) then go\n', 'see docs then go'), 'steps')).toEqual({ ineligible: MSG_STEPS_PLAIN });
  });

  it('rejects when the previous or next sibling is an ordered list', () => {
    expect(captureSelection(selecting(`1. one\n2. two\n\n${PARA}\n`, PARA), 'steps')).toEqual({ ineligible: MSG_STEPS_NEIGHBOUR });
    expect(captureSelection(selecting(`${PARA}\n\n1. one\n2. two\n`, PARA), 'steps')).toEqual({ ineligible: MSG_STEPS_NEIGHBOUR });
  });

  it('allows a bullet list neighbour (the codec keeps it separate)', () => {
    expect('ineligible' in captureSelection(selecting(`- a\n- b\n\n${PARA}\n`, PARA), 'steps')).toBe(false);
  });

  it('rejects text over the 4000 character steps cap', () => {
    const long = 'step '.repeat(AI_INPUT_CAP.steps / 5 + 10).trim();
    expect('ineligible' in captureSelection(selecting(`${long}\n`, long), 'steps')).toBe(true);
  });

  it('exposes the exact range for a whole paragraph', () => {
    const doc = docOf(`${PARA}\n`);
    const [a, b] = rangeOf(doc, PARA);
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, a, b) });
    const c = ok(captureSelection(state, 'steps'));
    expect([c.from, c.to]).toEqual([1, doc.child(0).nodeSize - 1]);
  });
});

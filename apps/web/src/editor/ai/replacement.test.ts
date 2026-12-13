// @vitest-environment node
import { AI_NO_CHANGE } from '@snapdoc/contracts';
import { pmToMarkdown, type PMDoc } from '@snapdoc/markdown';
import type { EditorState } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { MSG_STALE, MSG_UNSAFE, prepareReplacement, roundTrip, type Prepared } from './replacement';
import { captureSelection, type Captured } from './selection';
import { docOf, schema, selecting } from './testing';

it('round-trips checked blocks with their exact schema and marks', () => {
  const doc = docOf('## Verify access\n\nOpen **Settings**.');
  expect(roundTrip(schema, [doc.child(0), doc.child(1)]).eq(doc)).toBe(true);
});

const toMd = (doc: { toJSON(): unknown }): string => pmToMarkdown(doc.toJSON() as PMDoc);

function capture(state: EditorState, feature: Captured['feature']): Captured {
  const c = captureSelection(state, feature);
  if ('ineligible' in c) throw new Error(c.ineligible);
  return c;
}

function prepared(state: EditorState, c: Captured, answer: string): Prepared {
  const result = prepareReplacement(state, c, answer);
  if ('invalid' in result || 'unchanged' in result) throw new Error(`expected a replacement, got ${JSON.stringify(result)}`);
  return result;
}

function inline(md: string, needle: string, answer: string, feature: 'rewrite' | 'shorten' | 'fix_grammar' = 'rewrite') {
  const state = selecting(md, needle);
  const c = capture(state, feature);
  return { state, c, result: prepareReplacement(state, c, answer) };
}

describe('prepareReplacement: inline', () => {
  const MD = 'The quick brown fox jumps over the lazy dog.\n';

  it('replaces exactly the selected range, leaving prefix and suffix untouched', () => {
    const { state, c, result } = inline(MD, 'brown fox', 'red fox');
    if (!('kind' in result)) throw new Error('expected replacement');
    expect(result.kind).toBe('inline');
    expect([result.from, result.to]).toEqual([c.from, c.to]);
    const next = state.apply(state.tr.replaceWith(result.from, result.to, result.node));
    expect(next.doc.textContent).toBe('The quick red fox jumps over the lazy dog.');
    expect('previewText' in result && result.previewText).toBe('red fox');
  });

  it('keeps the selection leading and trailing whitespace', () => {
    const { state, result } = inline(MD, ' brown fox ', 'red fox');
    if (!('kind' in result)) throw new Error('expected replacement');
    const next = state.apply(state.tr.replaceWith(result.from, result.to, result.node));
    expect(next.doc.textContent).toBe('The quick red fox jumps over the lazy dog.');
    expect(result.node.text).toBe(' red fox ');
  });

  it('trims the model answer', () => {
    const { result } = inline(MD, 'brown fox', '\n  red fox  \n');
    expect('previewText' in result && result.previewText).toBe('red fox');
  });

  it('keeps the captured marks on the new text', () => {
    const { state, result } = inline('Say **hello brave world** today.\n', 'brave', 'bold');
    if (!('kind' in result)) throw new Error('expected replacement');
    expect(result.node.marks.map((m) => m.type.name)).toEqual(['bold']);
    const next = state.apply(state.tr.replaceWith(result.from, result.to, result.node));
    expect(toMd(next.doc)).toBe('Say **hello bold world** today.\n');
  });

  it('keeps bold + italic and their schema order', () => {
    const { state, result } = inline('Say ***hello brave world*** today.\n', 'brave', 'bold');
    if (!('kind' in result)) throw new Error('expected replacement');
    result.node.check();
    const next = state.apply(state.tr.replaceWith(result.from, result.to, result.node));
    next.doc.check();
    expect(next.doc.textContent).toBe('Say hello bold world today.');
  });

  it('works in a heading and in a list item without touching the structure', () => {
    const heading = inline('# Quarterly planning notes\n', 'planning', 'roadmap');
    if (!('kind' in heading.result)) throw new Error('expected replacement');
    const h = heading.state.apply(heading.state.tr.replaceWith(heading.result.from, heading.result.to, heading.result.node));
    expect(toMd(h.doc)).toBe('# Quarterly roadmap notes\n');

    const item = inline('- first item text\n- second\n', 'item text', 'entry');
    if (!('kind' in item.result)) throw new Error('expected replacement');
    const i = item.state.apply(item.state.tr.replaceWith(item.result.from, item.result.to, item.result.node));
    expect(toMd(i.doc)).toBe('- first entry\n- second\n');
  });

  it('reports NO_CHANGE and an identical answer as unchanged', () => {
    expect(inline(MD, 'brown fox', AI_NO_CHANGE).result).toEqual({ unchanged: true });
    expect(inline(MD, 'brown fox', ` ${AI_NO_CHANGE}\n`).result).toEqual({ unchanged: true });
    expect(inline(MD, 'brown fox', 'brown fox').result).toEqual({ unchanged: true });
    expect(inline(MD, ' brown fox ', '  brown fox').result).toEqual({ unchanged: true });
  });

  it.each([
    ['empty', ''],
    ['blank', '   \n '],
    ['multiline', 'red fox\nand a hare'],
    ['carriage return', 'red\rfox'],
    ['control character', 'red\u0007 fox'],
    ['NUL', 'red\u0000fox'],
    ['tab', 'red\tfox'],
    ['code fence', '```\nred fox\n```'],
    ['inline fence', 'use ``` here'],
    ['a markdown heading', '# red fox'],
    ['a bullet', '- red fox'],
    ['oversized', 'a'.repeat(24_001)],
  ])('rejects %s', (_label, answer) => {
    expect(inline(MD, 'brown fox', answer).result).toEqual({ invalid: MSG_UNSAFE });
  });

  it('accepts markdown-looking punctuation inside a sentence as literal text', () => {
    const { state, result } = inline(MD, 'brown fox', 'a *red* fox_with_snake_case');
    if (!('kind' in result)) throw new Error('expected replacement');
    const next = state.apply(state.tr.replaceWith(result.from, result.to, result.node));
    // The asterisks stay literal characters in one text node; the codec escapes them.
    expect(next.doc.textContent).toBe('The quick a *red* fox_with_snake_case jumps over the lazy dog.');
    expect(toMd(next.doc)).not.toBe(toMd(state.doc));
    const back = docOf(toMd(next.doc));
    expect(back.textContent).toBe(next.doc.textContent);
  });

  it.each(['see https://example.com now', 'visit www.example.com'])('rejects an answer the codec reads back as a link: %s', (answer) => {
    expect(inline(MD, 'brown fox', answer).result).toEqual({ invalid: MSG_UNSAFE });
  });

  it('rejects invisible and bidirectional control characters', () => {
    for (const ch of ['​', '‮', '⁦', '﻿']) {
      expect(inline(MD, 'brown fox', `red${ch}fox`).result).toEqual({ invalid: MSG_UNSAFE });
    }
  });

  it('allows a leading # or > that is not a block marker, but not a real one', () => {
    expect('kind' in inline(MD, 'brown fox', '#1 priority fox').result).toBe(true);
    expect('kind' in inline(MD, 'brown fox', '>50% faster fox').result).toBe(true);
    expect(inline(MD, 'brown fox', '# red fox').result).toEqual({ invalid: MSG_UNSAFE });
  });

  it('reports a stale state as invalid', () => {
    const { state, c } = inline(MD, 'brown fox', 'red fox');
    const edited = state.apply(state.tr.insertText('X', 1));
    expect(prepareReplacement(edited, c, 'red fox')).toEqual({ invalid: MSG_STALE });
  });
});

describe('prepareReplacement: steps', () => {
  const PARA = 'Open Settings, enable single sign-on, and save your changes.';
  const MD = `Intro paragraph here.\n\n${PARA}\n\nClosing paragraph here.\n`;
  const ANSWER = 'Open Settings.\nEnable single sign-on.\nSave your changes.';

  const steps = (answer: string, md = MD) => {
    const state = selecting(md, PARA);
    const c = capture(state, 'steps');
    return { state, c, result: prepareReplacement(state, c, answer) };
  };

  it('builds a native, schema-valid ordered list for the whole paragraph', () => {
    const { state, c, result } = steps(ANSWER);
    if (!('kind' in result)) throw new Error(`expected replacement, got ${JSON.stringify(result)}`);
    expect(result.kind).toBe('ordered_list');
    expect([result.from, result.to]).toEqual([c.paragraphFrom, c.paragraphTo]);
    expect('steps' in result && result.steps).toEqual(['Open Settings.', 'Enable single sign-on.', 'Save your changes.']);
    result.node.check();
    expect(result.node.type.name).toBe('orderedList');
    expect(result.node.attrs).toMatchObject({ start: 1 });
    expect(result.node.childCount).toBe(3);
    result.node.forEach((item) => {
      expect(item.type.name).toBe('listItem');
      expect(item.child(0).type.name).toBe('paragraph');
    });
    const next = state.apply(state.tr.replaceWith(result.from, result.to, result.node));
    next.doc.check();
    expect(next.doc.childCount).toBe(3);
  });

  it('round-trips through the codec to the same structure with neighbours unchanged', () => {
    const { state, result } = steps(ANSWER);
    if (!('kind' in result)) throw new Error('expected replacement');
    const next = state.apply(state.tr.replaceWith(result.from, result.to, result.node));
    const md = toMd(next.doc);
    expect(md).toBe(
      'Intro paragraph here.\n\n1. Open Settings.\n2. Enable single sign-on.\n3. Save your changes.\n\nClosing paragraph here.\n',
    );
    const back = docOf(md);
    // Reloading gives the list explicit source-form attrs (marker "."); structure and text match.
    expect(toMd(back)).toBe(md);
    expect(back.childCount).toBe(3);
    expect(back.child(1).type.name).toBe('orderedList');
    expect(back.child(1).textContent).toBe(next.doc.child(1).textContent);
    expect(back.child(1).childCount).toBe(3);
    expect(back.child(0).eq(state.doc.child(0))).toBe(true);
    expect(back.child(2).eq(state.doc.child(2))).toBe(true);
  });

  it('tolerates blank lines between steps and surrounding whitespace', () => {
    const { result } = steps('\n  Open Settings.\n\nEnable single sign-on.\r\n\r\n Save your changes. \n');
    expect('steps' in result && result.steps.length).toBe(3);
  });

  it('works for the document with a single paragraph and for a document with front matter', () => {
    expect('kind' in steps(ANSWER, `${PARA}\n`).result).toBe(true);
    expect('kind' in steps(ANSWER, `---\ntitle: X\n---\n\n${MD}`).result).toBe(true);
  });

  it('works next to a bullet list and a table', () => {
    expect('kind' in steps(ANSWER, `- a\n- b\n\n${PARA}\n\n| h | i |\n| - | - |\n| 1 | 2 |\n`).result).toBe(true);
  });

  it('reports NO_CHANGE as unchanged', () => {
    expect(steps(AI_NO_CHANGE).result).toEqual({ unchanged: true });
  });

  it.each([
    ['numbered lines', '1. Open Settings.\n2. Enable SSO.'],
    ['numbered with parenthesis', '1) Open Settings.\n2) Enable SSO.'],
    ['bulleted lines', '- Open Settings.\n- Enable SSO.'],
    ['star bullets', '* Open Settings.\n* Enable SSO.'],
    ['unicode bullets', '• Open Settings.\n• Enable SSO.'],
    ['a heading', '# Steps\nOpen Settings.\nEnable SSO.'],
    ['a quote', '> Open Settings.\n> Enable SSO.'],
    ['html', 'Open <b>Settings</b>.\nEnable SSO.'],
    ['a fence', '```\nOpen Settings.\nEnable SSO.\n```'],
    ['one line', 'Open Settings and enable SSO.'],
    ['eleven lines', Array.from({ length: 11 }, (_, i) => `Do thing ${i + 1}.`).join('\n')],
    ['an overlong line', `Open Settings.\n${'x'.repeat(1_001)}`],
    ['a control character', 'Open Settings.\nEnable\u0007 SSO.'],
    ['empty', ''],
  ])('rejects %s', (_label, answer) => {
    expect(steps(answer).result).toEqual({ invalid: MSG_UNSAFE });
  });

  it('accepts exactly 2 and exactly 10 lines', () => {
    expect('kind' in steps('Open Settings.\nEnable SSO.').result).toBe(true);
    const ten = Array.from({ length: 10 }, (_, i) => `Do thing ${i + 1}.`).join('\n');
    expect('kind' in steps(ten).result).toBe(true);
  });

  it.each(['Open https://example.com now.', 'Open www.example.com now.'])(
    'rejects a line the codec reads back as a link (GFM literal autolink): %s',
    (line) => {
      expect(steps(`${line}\nEnable SSO.`).result).toEqual({ invalid: MSG_UNSAFE });
    },
  );

  it('accepts plain text that stays plain through the codec', () => {
    const result = steps('Open the example dot com site.\nEnable SSO.').result;
    expect('steps' in result && result.steps[0]).toBe('Open the example dot com site.');
  });

  it('keeps ordinary numbers in a line (only a leading marker is rejected)', () => {
    const { result } = steps('Open port 8080 on the router.\n2.5 GB of space is needed.\nSave it.');
    expect('kind' in result).toBe(true);
  });
});


it('refuses lost, duplicated and nested formatting and keeps link destinations local', () => {
  const state = selecting('See [docs](https://private.test) **now**.', 'See docs now');
  for (const feature of ['rewrite', 'shorten', 'fix_grammar'] as const) {
    const c = capture(state, feature);
    expect(c.encoded).toBe('See ⟪m1⟫docs⟪/m1⟫ ⟪m2⟫now⟪/m2⟫');
    for (const raw of ['Go', c.encoded + '⟪m1⟫x⟪/m1⟫', '⟪m1⟫⟪m2⟫go⟪/m2⟫⟪/m1⟫'])
      expect(prepareReplacement(state, c, raw)).toEqual({invalid: MSG_UNSAFE});
    expect(prepareReplacement(state, c, c.encoded!.replace('See', 'Go'))).toMatchObject({ kind: 'inline', previewText: 'Go docs now' });
  }
});

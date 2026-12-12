// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { docOf } from '../ai/testing';
import { activeIndex, headingsOf, sameOutline } from './headings';

describe('headingsOf', () => {
  it('lists top-level headings with level, text and position', () => {
    const doc = docOf('# Title\n\nText.\n\n## Setup *now*\n\n> ## Quoted\n\n### Deep\n\n##\n');
    const out = headingsOf(doc);
    expect(out.map((e) => [e.level, e.text])).toEqual([[1, 'Title'], [2, 'Setup now'], [3, 'Deep']]);
    for (const e of out) expect(doc.nodeAt(e.pos)?.type.name).toBe('heading');
  });

  it('is empty for a document without headings', () => {
    expect(headingsOf(docOf('Just text.\n'))).toEqual([]);
  });
});

describe('sameOutline', () => {
  it('compares entries by value', () => {
    const a = headingsOf(docOf('# A\n\n## B\n'));
    expect(sameOutline(a, headingsOf(docOf('# A\n\n## B\n')))).toBe(true);
    expect(sameOutline(a, headingsOf(docOf('# A\n\n## C\n')))).toBe(false);
    expect(sameOutline(a, headingsOf(docOf('# A\n')))).toBe(false);
  });
});

describe('activeIndex', () => {
  it('picks the last heading at or above the line', () => {
    expect(activeIndex([], 10)).toBe(-1);
    expect(activeIndex([50, 300], 10)).toBe(-1);
    expect(activeIndex([-200, 5, 300], 10)).toBe(1);
    expect(activeIndex([-400, -200], 10)).toBe(1);
  });
});

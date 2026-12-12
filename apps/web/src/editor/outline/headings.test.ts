// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { docOf } from '../ai/testing';
import { activeIndex, activeLine, ascending, headingsOf, sameOutline } from './headings';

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

  it('keeps the first image under each heading, for the outline thumbnail', () => {
    const doc = docOf('# Title\n\nIntro.\n\n## One\n\n![a](images/one.png)\n\nText ![b](images/two.png)\n\n## Two\n\nNo picture.\n\n## Three\n\n![c](images/three.png)\n');
    expect(headingsOf(doc).map((e) => [e.text, e.image])).toEqual([
      ['Title', null],
      ['One', 'images/one.png'],
      ['Two', null],
      ['Three', 'images/three.png'],
    ]);
  });
});

describe('sameOutline', () => {
  it('compares entries by value', () => {
    const a = headingsOf(docOf('# A\n\n## B\n'));
    expect(sameOutline(a, headingsOf(docOf('# A\n\n## B\n')))).toBe(true);
    expect(sameOutline(a, headingsOf(docOf('# A\n\n## C\n')))).toBe(false);
    expect(sameOutline(a, headingsOf(docOf('# A\n')))).toBe(false);
    expect(sameOutline(headingsOf(docOf('# A\n\n![x](images/a.png)\n')), headingsOf(docOf('# A\n\n![x](images/b.png)\n')))).toBe(false);
  });
});

describe('activeLine', () => {
  it('is 55 % of the scroller height', () => {
    expect(activeLine(1000)).toBe(550);
    expect(activeLine(0)).toBe(0);
  });
});

describe('activeIndex', () => {
  it('picks the last heading at or above the line', () => {
    expect(activeIndex([], 10)).toBe(-1);
    expect(activeIndex([50, 300], 10)).toBe(-1);
    expect(activeIndex([-200, 5, 300], 10)).toBe(1);
    expect(activeIndex([-400, -200], 10)).toBe(1);
  });

  it('equals the old linear scan (stop at the first heading below the line) on any measured tops', () => {
    const linear = (tops: number[], y: number) => {
      let active = -1;
      for (let i = 0; i < tops.length; i++) {
        if (tops[i]! <= y) active = i;
        else break;
      }
      return active;
    };
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
    for (let round = 0; round < 300; round++) {
      // Mostly ascending tops, sometimes a heading with no DOM (NaN) or one out of order.
      const raw = Array.from({ length: rnd(12) }, (_, i) => (rnd(15) === 0 ? NaN : i * 100 + rnd(60) - 30));
      const y = rnd(1300) - 100;
      expect(activeIndex(ascending(raw), y), JSON.stringify({ raw, y })).toBe(linear(raw.map((t) => (Number.isNaN(t) ? Infinity : t)), y));
    }
  });
});

describe('ascending', () => {
  it('turns a missing heading into infinitely far down and never lets a heading sit above the one before it', () => {
    expect(ascending([10, NaN, 30])).toEqual([10, Infinity, Infinity]);
    expect(ascending([10, 5, 30])).toEqual([10, 10, 30]);
    expect(ascending([])).toEqual([]);
  });
});

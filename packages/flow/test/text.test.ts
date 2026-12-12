import { describe, expect, it } from 'vitest';
import { measure, wrap } from '../src/text';
import type { Weight } from '../src/text';

const WEIGHTS: Weight[] = [400, 600, 700];
const SIZE = 14;
const ELLIPSIS = '…';

describe('measure', () => {
  it('is zero for the empty string', () => {
    expect(measure('', SIZE, 400)).toBe(0);
  });

  it.each(WEIGHTS)('is additive over characters (weight %i)', (weight) => {
    const text = 'Map claims, Pilot passed?';
    const sum = [...text].reduce((total, ch) => total + measure(ch, SIZE, weight), 0);
    expect(measure(text, SIZE, weight)).toBeCloseTo(sum, 9);
  });

  it('is additive over concatenation', () => {
    expect(measure('Map claims', SIZE, 600)).toBeCloseTo(measure('Map ', SIZE, 600) + measure('claims', SIZE, 600), 9);
  });

  it.each(WEIGHTS)('scales linearly with size (weight %i)', (weight) => {
    const base = measure('Enforce SSO', 10, weight);
    expect(base).toBeGreaterThan(0);
    expect(measure('Enforce SSO', 20, weight)).toBeCloseTo(base * 2, 9);
    expect(measure('Enforce SSO', 15, weight)).toBeCloseTo(base * 1.5, 9);
    expect(measure('Enforce SSO', 5, weight)).toBeCloseTo(base / 2, 9);
  });

  it('is wider at weight 600 than 400 for "Map claims"', () => {
    expect(measure('Map claims', SIZE, 600)).toBeGreaterThan(measure('Map claims', SIZE, 400));
  });

  it('is wider at weight 700 than 600 for "Map claims"', () => {
    expect(measure('Map claims', SIZE, 700)).toBeGreaterThan(measure('Map claims', SIZE, 600));
  });

  it('is positive for every printable ASCII character', () => {
    for (let code = 32; code < 127; code++) expect(measure(String.fromCharCode(code), SIZE, 400)).toBeGreaterThan(0);
  });

  it('gives different widths to narrow and wide letters', () => {
    expect(measure('i', SIZE, 400)).toBeLessThan(measure('W', SIZE, 400));
  });

  it('counts an unknown CJK character as exactly 1 em', () => {
    expect(measure('日', 16, 400)).toBe(16);
    expect(measure('日', 10, 600)).toBe(10);
    expect(measure('日本語', 12, 700)).toBe(36);
  });

  it.each([
    ['Hangul', '한'],
    ['Hiragana', 'あ'],
    ['fullwidth form', 'Ａ'],
    ['emoji', '😀'],
  ])('counts %s as 1 em', (_name, ch) => {
    expect(measure(ch, 20, 400)).toBe(20);
  });

  it('counts a CJK character the same at every weight', () => {
    expect(measure('日', SIZE, 400)).toBe(measure('日', SIZE, 700));
  });

  it('counts an unknown non-wide character as 0.62 em', () => {
    expect(measure('α', 10, 400)).toBeCloseTo(6.2, 9);
  });

  it('is deterministic', () => {
    expect(measure('Pilot passed?', SIZE, 600)).toBe(measure('Pilot passed?', SIZE, 600));
  });

  it('measures an astral character once, not once per surrogate half', () => {
    expect(measure('😀😀', 10, 400)).toBe(20);
  });
});

describe('wrap', () => {
  const widthOf = (text: string, weight: Weight = 600, size = SIZE) => measure(text, size, weight);

  it('keeps a short label on one line', () => {
    expect(wrap('Map claims', 1000, SIZE, 600)).toEqual({ lines: ['Map claims'], fits: true });
  });

  it('keeps a label that exactly fills the width on one line', () => {
    const width = widthOf('Map claims');
    expect(wrap('Map claims', width, SIZE, 600)).toEqual({ lines: ['Map claims'], fits: true });
  });

  it('splits on spaces into two lines, each within the width', () => {
    const width = widthOf('Configure identity') + 0.01;
    const result = wrap('Configure identity provider now', width, SIZE, 600);
    expect(result).toEqual({ lines: ['Configure identity', 'provider now'], fits: true });
    for (const line of result.lines) expect(widthOf(line)).toBeLessThanOrEqual(width);
  });

  it('breaks as late as possible (greedy)', () => {
    const width = widthOf('aaa bbb') + 0.01;
    expect(wrap('aaa bbb ccc', width, SIZE, 600).lines).toEqual(['aaa bbb', 'ccc']);
  });

  it('moves a word to the next line when it would overflow by a hair', () => {
    const width = widthOf('aaa bbb') - 0.01;
    expect(wrap('aaa bbb', width, SIZE, 600).lines).toEqual(['aaa', 'bbb']);
  });

  it('collapses runs of spaces and ignores leading or trailing spaces', () => {
    expect(wrap('Map   claims', 1000, SIZE, 600).lines).toEqual(['Map claims']);
    expect(wrap(' Map claims ', 1000, SIZE, 600).lines).toEqual(['Map claims']);
  });

  it('breaks a single long word by characters', () => {
    const word = 'Supercalifragilisticexpialidocious';
    const width = 80;
    const result = wrap(word, width, SIZE, 600, 10);
    expect(result.fits).toBe(true);
    expect(result.lines.length).toBeGreaterThan(1);
    expect(result.lines.join('')).toBe(word);
    for (const line of result.lines) {
      expect(line).not.toContain(' ');
      expect(widthOf(line)).toBeLessThanOrEqual(width);
    }
  });

  it('fills each character-broken line greedily', () => {
    const word = 'WWWWWWWWWWWWWWWWWW';
    const width = widthOf('WWWWW') + 0.01;
    const result = wrap(word, width, SIZE, 600, 10);
    expect(result.lines.slice(0, -1).every((line) => line === 'WWWWW')).toBe(true);
    expect(result.lines.join('')).toBe(word);
  });

  it('breaks a long word that follows a short one', () => {
    const result = wrap('Go Supercalifragilisticexpialidocious', 90, SIZE, 600, 10);
    expect(result.lines.join(' ').replace(/ /g, '').endsWith('Supercalifragilisticexpialidocious')).toBe(true);
    for (const line of result.lines) expect(widthOf(line)).toBeLessThanOrEqual(90);
  });

  it('breaks CJK text (no spaces) by characters', () => {
    const text = '日本語のテキストです';
    const width = 14 * 4 + 0.01; // four characters per line at 14px
    const result = wrap(text, width, 14, 400, 5);
    expect(result.lines).toEqual(['日本語の', 'テキスト', 'です']);
    expect(result.fits).toBe(true);
  });

  it('never returns more than 2 lines by default', () => {
    for (const text of [
      'one two three four five six seven eight nine ten eleven twelve',
      'Supercalifragilisticexpialidocious Supercalifragilisticexpialidocious',
      'x'.repeat(200),
      '日本語のテキストです日本語のテキストです日本語のテキスト',
    ]) {
      const result = wrap(text, 120, SIZE, 600);
      expect(result.lines.length).toBeLessThanOrEqual(2);
    }
  });

  it.each([1, 2, 3, 4])('never returns more than maxLines = %i lines', (maxLines) => {
    const text = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu';
    const result = wrap(text, 100, SIZE, 600, maxLines);
    expect(result.lines.length).toBeLessThanOrEqual(maxLines);
    expect(result.lines).toHaveLength(maxLines);
    expect(result.fits).toBe(false);
  });

  it('sets fits=false and ends with an ellipsis when cut', () => {
    const result = wrap('one two three four five six seven eight nine ten', 100, SIZE, 600);
    expect(result.fits).toBe(false);
    expect(result.lines).toHaveLength(2);
    expect(result.lines[1]!.endsWith(ELLIPSIS)).toBe(true);
  });

  it('leaves the first line uncut and without an ellipsis', () => {
    const result = wrap('one two three four five six seven eight nine ten', 100, SIZE, 600);
    expect(result.lines[0]!.includes(ELLIPSIS)).toBe(false);
    expect(widthOf(result.lines[0]!)).toBeLessThanOrEqual(100);
  });

  it('keeps the cut line within the width, ellipsis included', () => {
    for (const width of [60, 80, 100, 120, 160]) {
      const result = wrap('Configure the identity provider for every workspace member today', width, SIZE, 600);
      expect(result.fits).toBe(false);
      expect(result.lines[1]!.endsWith(ELLIPSIS)).toBe(true);
      expect(widthOf(result.lines[1]!)).toBeLessThanOrEqual(width);
    }
  });

  it('keeps the cut line within the width for a single overlong word', () => {
    const result = wrap('x'.repeat(100), 90, SIZE, 600);
    expect(result.fits).toBe(false);
    expect(result.lines).toHaveLength(2);
    expect(result.lines[1]!.endsWith(ELLIPSIS)).toBe(true);
    expect(widthOf(result.lines[1]!)).toBeLessThanOrEqual(90);
  });

  it('keeps the cut line within the width for CJK text and drops no half of a pair', () => {
    const result = wrap('日本語のテキストです'.repeat(4), 100, 14, 400);
    expect(result.fits).toBe(false);
    expect(result.lines[1]!.endsWith(ELLIPSIS)).toBe(true);
    expect(measure(result.lines[1]!, 14, 400)).toBeLessThanOrEqual(100);
  });

  it('does not split an emoji when cutting', () => {
    const result = wrap('😀'.repeat(30), 100, 14, 400);
    expect(result.fits).toBe(false);
    expect(result.lines.join('')).not.toMatch(/\p{Surrogate}/u);
    expect(measure(result.lines[1]!, 14, 400)).toBeLessThanOrEqual(100);
  });

  it('does not leave a space before the ellipsis', () => {
    const result = wrap('aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj', 70, SIZE, 600);
    expect(result.fits).toBe(false);
    expect(result.lines[1]!).not.toMatch(/ …$/);
  });

  it('fits=true when the text needs exactly maxLines lines', () => {
    const width = Math.max(widthOf('aaa bbb'), widthOf('ccc ddd')) + 0.01;
    expect(wrap('aaa bbb ccc ddd', width, SIZE, 600)).toEqual({ lines: ['aaa bbb', 'ccc ddd'], fits: true });
  });

  it('fits=false when the text needs one line more than maxLines', () => {
    const width = Math.max(widthOf('aaa bbb'), widthOf('ccc ddd')) + 0.01;
    const result = wrap('aaa bbb ccc ddd eee', width, SIZE, 600);
    expect(result.fits).toBe(false);
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0]).toBe('aaa bbb');
    expect(result.lines[1]!.endsWith(ELLIPSIS)).toBe(true);
  });

  it('respects the weight when deciding where to wrap', () => {
    const text = 'Map claims now';
    const width = measure('Map claims', SIZE, 400) + 0.01;
    expect(wrap(text, width, SIZE, 400).lines[0]).toBe('Map claims');
    // The same width is too narrow at weight 700, so the first line is shorter.
    expect(wrap(text, width, SIZE, 700).lines[0]).toBe('Map');
  });

  it('respects the size when deciding where to wrap', () => {
    const text = 'Map claims now';
    const width = measure('Map claims', 14, 600) + 0.01;
    expect(wrap(text, width, 14, 600).lines[0]).toBe('Map claims');
    expect(wrap(text, width, 20, 600).lines[0]).toBe('Map');
  });

  it('is deterministic', () => {
    const args = ['Configure identity provider for the whole workspace today', 110, SIZE, 600] as const;
    const first = wrap(...args);
    expect(wrap(...args)).toEqual(first);
    expect(wrap(...args)).toEqual(first);
  });

  it('does not mutate or depend on earlier calls', () => {
    const a = wrap('one two three four five six', 70, SIZE, 600);
    wrap('something else entirely long enough to wrap twice or more', 50, SIZE, 400, 3);
    expect(wrap('one two three four five six', 70, SIZE, 600)).toEqual(a);
  });
});

import { describe, expect, it } from 'vitest';
import { diffLines } from '../src/services/text-diff.js';

const from = (lines: { op: string; text: string }[]) => lines.filter((l) => l.op !== 'add').map((l) => l.text);
const to = (lines: { op: string; text: string }[]) => lines.filter((l) => l.op !== 'del').map((l) => l.text);
const split = (s: string) => (s === '' ? [] : s.replace(/\n$/, '').split('\n'));

/** Length of the longest common subsequence, by DP: the reference for minimality. */
function lcs(a: string[], b: string[]): number {
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i]![j] = a[i - 1] === b[j - 1] ? dp[i - 1]![j - 1]! + 1 : Math.max(dp[i - 1]![j]!, dp[i]![j - 1]!);
    }
  }
  return dp[a.length]![b.length]!;
}

describe('diffLines', () => {
  it('reports nothing for equal texts', () => {
    const diff = diffLines('a\nb\n', 'a\nb\n');
    expect(diff).toMatchObject({ added: 0, removed: 0, truncated: false });
    expect(diff.lines.every((l) => l.op === 'eq')).toBe(true);
  });

  it('marks a changed line as one removal and one addition, in place', () => {
    const diff = diffLines('# T\n\nold line\n\nend\n', '# T\n\nnew line\n\nend\n');
    expect(diff.lines).toEqual([
      { op: 'eq', text: '# T' },
      { op: 'eq', text: '' },
      { op: 'del', text: 'old line' },
      { op: 'add', text: 'new line' },
      { op: 'eq', text: '' },
      { op: 'eq', text: 'end' },
    ]);
    expect(diff).toMatchObject({ added: 1, removed: 1 });
  });

  it('handles empty sides', () => {
    expect(diffLines('', 'a\nb').lines).toEqual([{ op: 'add', text: 'a' }, { op: 'add', text: 'b' }]);
    expect(diffLines('a', '').lines).toEqual([{ op: 'del', text: 'a' }]);
    expect(diffLines('', '').lines).toEqual([]);
  });

  it('treats CRLF like LF', () => {
    expect(diffLines('a\r\nb\r\n', 'a\nb\n').added).toBe(0);
  });

  it('reports truncated past the edit budget instead of spinning', () => {
    const a = Array.from({ length: 50 }, (_, i) => `a${i}`).join('\n');
    const b = Array.from({ length: 50 }, (_, i) => `b${i}`).join('\n');
    expect(diffLines(a, b, 10)).toEqual({ lines: [], added: 0, removed: 0, truncated: true });
    expect(diffLines(a, b).truncated).toBe(false);
  });

  it('reconstructs both texts and is minimal on random inputs', () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    for (let round = 0; round < 300; round++) {
      const a = Array.from({ length: rand(12) }, () => 'xyzw'[rand(4)]!);
      const b = Array.from({ length: rand(12) }, () => 'xyzw'[rand(4)]!);
      const diff = diffLines(a.join('\n'), b.join('\n'));
      expect(from(diff.lines)).toEqual(split(a.join('\n')));
      expect(to(diff.lines)).toEqual(split(b.join('\n')));
      const common = diff.lines.filter((l) => l.op === 'eq').length;
      expect(common).toBe(lcs(split(a.join('\n')), split(b.join('\n'))));
    }
  });
});

/**
 * Front matter (`---` YAML or `+++` TOML at the very start of a file). remark-frontmatter is
 * not installed, and without it `---\ntitle: x\n---` parses as a rule plus a setext heading,
 * which would rewrite the block on the first save. So the codec splits it off before parsing
 * and carries it as one raw block with its exact text.
 */
export interface FrontmatterSplit {
  /** The block exactly as written, from the opening fence to the end of the closing fence line. */
  source: string;
  /** The line break and blank lines between the block and the body, as written. */
  gap: string;
  /** Everything after the gap. */
  body: string;
}

const KEY: Record<string, RegExp> = {
  '---': /^[A-Za-z0-9_"'][^\n]*?:(?:[ \t]|$)/m,
  '+++': /^[A-Za-z0-9_"'-]+[ \t]*=/m,
};

export function splitFrontmatter(md: string): FrontmatterSplit | null {
  const open = /^(---|\+\+\+)[ \t]*\n/.exec(md);
  if (!open) return null;
  const fence = open[1]!;
  let lineStart = open[0].length;
  while (lineStart <= md.length) {
    const nl = md.indexOf('\n', lineStart);
    const lineEnd = nl === -1 ? md.length : nl;
    const line = md.slice(lineStart, lineEnd).replace(/[ \t]+$/, '');
    if (line === fence || (fence === '---' && line === '...')) {
      const content = md.slice(open[0].length, lineStart);
      // A document that merely starts with a rule must not be mistaken for front matter:
      // the first line has to hold something and the block has to look like keys.
      const first = content.split('\n')[0] ?? '';
      if (first.trim() === '' || !KEY[fence]!.test(content)) return null;
      const rest = md.slice(lineEnd);
      const gap = /^\n(?:[ \t]*\n)*/.exec(rest)?.[0] ?? '';
      return { source: md.slice(0, lineEnd), gap, body: rest.slice(gap.length) };
    }
    if (nl === -1) return null;
    lineStart = nl + 1;
  }
  return null;
}

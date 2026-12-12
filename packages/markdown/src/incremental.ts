/**
 * Incremental ProseMirror -> markdown: the same text as `pmToMarkdown`, but each top-level block's
 * markdown is cached by the identity of its block, so a save after a small edit stringifies only
 * the blocks that changed. In the editor the keys are ProseMirror nodes, which are immutable and
 * keep their identity across transactions that do not touch them.
 *
 * Why joining per-block text is exact: `remark-stringify` writes the root's children one by one
 * (each with the same `before`/`after` context) and joins them with one blank line. Its join rules
 * only differ for indented code (never written: `fences: true`) and inside list items (a root has
 * no `spread`). The one thing that crosses blocks is a list's bullet: a list right after another
 * list switches to the other bullet (`bulletLastUsed`). So adjacent lists are stringified together,
 * uncached, and everything else is stringified alone and cached.
 *
 * Measured on the 2,000-block perf document: stringify is ~95% of a save's serialise (52 ms of 57).
 */
import type { Root, RootContent } from 'mdast';
import { topBlockToMdast } from './codec';
import type { PMNode } from './define';
import { stringifyMarkdown } from './parse';

interface Entry {
  /** mdast type of the block's first and last node; null when it writes nothing (empty paragraph). */
  first: string | null;
  last: string | null;
  /** The block's markdown on its own, without the trailing newline; filled on first use. */
  text: string | null;
}

/**
 * Stringify `nodes` as the root's children and return what remark wrote for them, without the
 * final newline. A thematic break goes after them as a sentinel: the root then always ends in
 * "\n\n---\n", so the nodes' own text is exact even when it ends in a newline itself.
 */
function stringifyRun(nodes: RootContent[]): string {
  const out = stringifyMarkdown({ type: 'root', children: [...nodes, { type: 'thematicBreak' }] } as Root);
  const sentinel = '\n\n---\n';
  if (!out.endsWith(sentinel)) throw new Error('incremental markdown: unexpected sentinel output');
  return out.slice(0, -sentinel.length);
}

export interface IncrementalMarkdown<K extends object> {
  /** The markdown of a doc whose top-level blocks are `children` (as `pmToMarkdown` writes it). */
  markdown(children: readonly K[]): string;
  /** Fill the cache for up to `budgetMs` of work; true when every block is cached. For idle warm-up. */
  warm(children: readonly K[], budgetMs: number): boolean;
}

/** `toJSON(block)` gives the block as PM JSON (in the editor, `node.toJSON()`). */
export function createIncrementalMarkdown<K extends object>(toJSON: (block: K) => PMNode): IncrementalMarkdown<K> {
  const cache = new WeakMap<K, Entry>();

  const entryOf = (block: K): Entry => {
    let entry = cache.get(block);
    if (!entry) {
      const nodes = topBlockToMdast(toJSON(block));
      entry = { first: nodes[0]?.type ?? null, last: nodes.at(-1)?.type ?? null, text: nodes.length === 0 ? '' : null };
      if (entry.text === null) entry.text = stringifyRun(nodes);
      cache.set(block, entry);
    }
    return entry;
  };

  const body = (children: readonly K[]): string => {
    const parts: string[] = [];
    let run: K[] | null = null; // adjacent lists, stringified together
    let lastType: string | null = null;
    let previous: K | null = null; // the last block that wrote something
    const flushRun = () => {
      if (run) parts.push(stringifyRun(run.flatMap((b) => topBlockToMdast(toJSON(b)))));
      run = null;
    };
    for (const block of children) {
      const entry = entryOf(block);
      if (entry.first === null) continue; // writes nothing; its neighbours become adjacent
      if (entry.first === 'list' && lastType === 'list') {
        // This list touches the one before: move that block from `parts` into a shared run.
        if (!run) {
          parts.pop();
          run = [previous!];
        }
        run.push(block);
      } else {
        flushRun();
        parts.push(entry.text!);
      }
      lastType = entry.last;
      previous = block;
    }
    flushRun();
    return parts.length === 0 ? stringifyMarkdown({ type: 'root', children: [] }) : `${parts.join('\n\n')}\n`;
  };

  return {
    markdown(children) {
      const first = children[0];
      const json = first ? toJSON(first) : null;
      if (json?.type === 'rawMarkdown' && json.attrs?.kind === 'frontmatter') {
        // As pmToMarkdown: front matter is written back verbatim, then the body.
        const text = body(children.slice(1));
        const source = String(json.attrs.source ?? '');
        const gap = typeof json.attrs.gap === 'string' && json.attrs.gap.startsWith('\n') ? json.attrs.gap : '\n\n';
        return text === '' ? `${source}\n` : `${source}${gap}${text}`;
      }
      return body(children);
    },
    warm(children, budgetMs) {
      const end = performance.now() + budgetMs;
      for (const block of children) {
        if (!cache.has(block)) {
          entryOf(block);
          if (performance.now() >= end) return false;
        }
      }
      return true;
    },
  };
}

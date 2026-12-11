import type { PMMark, PMNode } from './define';

/** Plain text of a PM node (all descendant text, hard breaks as newlines). */
export function textOf(node: PMNode): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  return (node.content ?? []).map(textOf).join('');
}

/** Containers that need content get one empty paragraph rather than an invalid empty node. */
export function orEmptyParagraph(content: PMNode[]): PMNode[] {
  return content.length > 0 ? content : [{ type: 'paragraph' }];
}

/** `paragraph block*` containers (list items, task items): the first child must be a paragraph. */
export function withLeadingParagraph(content: PMNode[]): PMNode[] {
  return content[0]?.type === 'paragraph' ? content : [{ type: 'paragraph' }, ...content];
}

/** Stable identity of a mark: type plus attrs with keys sorted and null/undefined dropped. */
export function markKey(mark: PMMark): string {
  const attrs = Object.entries(mark.attrs ?? {})
    .filter(([, v]) => v !== null && v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${mark.type}${JSON.stringify(attrs)}`;
}

/** Build a node, leaving out empty `attrs` and `content`. */
export function node(type: string, attrs?: Record<string, unknown>, content?: PMNode[]): PMNode {
  const out: PMNode = { type };
  if (attrs && Object.keys(attrs).length > 0) out.attrs = attrs;
  if (content && content.length > 0) out.content = content;
  return out;
}

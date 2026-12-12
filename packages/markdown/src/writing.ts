import { AiWritingResultText, type AiWritingMode } from '@snapdoc/contracts';
import type { Paragraph, PhrasingContent } from 'mdast';
import { parseMarkdown } from './parse';

const plain = (children: PhrasingContent[]): boolean =>
  children.length === 1 && children[0]?.type === 'text' && AiWritingResultText.blocks.safeParse(children[0].value).success;

/** Validate the source before asking the document codec to convert it. */
export function validateWriting(mode: AiWritingMode, raw: string): { ok: true; text: string } | { ok: false } {
  const result = AiWritingResultText[mode].safeParse(raw);
  if (!result.success) return { ok: false };
  const text = result.data;
  // These can otherwise fall back to ordinary text when a reference is undefined.
  if (/```|^ *~~~|!\[|^ {0,3}\[[^\]\n]+\]:/m.test(text)) return { ok: false };
  const { children } = parseMarkdown(text);
  if (mode !== 'blocks') {
    const block = children[0];
    const child = block?.type === 'paragraph' ? block.children[0] : undefined;
    return children.length === 1 && block?.type === 'paragraph' && block.children.length === 1
      && child?.type === 'text' && child.value === text ? { ok: true, text } : { ok: false };
  }

  if (children.length < 1 || children.length > 6) return { ok: false };
  let items = 0;
  for (const block of children) {
    if (block.type === 'paragraph' && plain(block.children)) continue;
    if (block.type === 'heading' && (block.depth === 2 || block.depth === 3) && plain(block.children)) continue;
    if (block.type !== 'list' || (block.ordered && block.start !== 1)) return { ok: false };
    items += block.children.length;
    if (items > 10 || !block.children.every((item) => {
      const body: Paragraph | undefined = item.children[0]?.type === 'paragraph' ? item.children[0] : undefined;
      return item.checked == null && item.children.length === 1 && body !== undefined && plain(body.children);
    })) return { ok: false };
  }
  return { ok: true, text };
}

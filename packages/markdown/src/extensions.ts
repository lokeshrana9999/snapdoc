import type { AnyExtension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { blocks } from './blocks';
import { marks } from './marks';

/**
 * Every Tiptap extension the editor needs, in schema order. Imports cleanly in Node: nothing
 * here touches the DOM until an editor is created (`getSchema(extensions)` works headless).
 *
 * StarterKit supplies the plain parts (Document, Paragraph, Text, Heading, Blockquote,
 * CodeBlock, HorizontalRule, HardBreak, Bold, Italic, Strike, Link and the editor chrome:
 * history, drop/gap cursor, list keymap). What the codec owns is switched off or added:
 *   - lists, list items and task lists come from the block files (@tiptap/extension-list),
 *   - the Code mark is ours (marks/code.ts) so it can combine with bold and links,
 *   - Underline and TrailingNode are off: markdown has no underline, and a trailing empty
 *     paragraph would change the document on load.
 * Each block / mark file adds the rest (tables, images, task items, fidelity attributes).
 */
export const extensions: AnyExtension[] = [
  StarterKit.configure({
    bulletList: false,
    orderedList: false,
    listItem: false,
    code: false,
    underline: false,
    trailingNode: false,
    link: { openOnClick: false },
  }),
  ...blocks.flatMap((block) => block.tiptap ?? []),
  ...marks.flatMap((mark) => mark.tiptap ?? []),
];

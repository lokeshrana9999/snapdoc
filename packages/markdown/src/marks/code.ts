import { Mark, markInputRule, markPasteRule, mergeAttributes } from '@tiptap/core';
import type { InlineCode } from 'mdast';
import { defineMark } from '../define';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    code: {
      setCode: () => ReturnType;
      toggleCode: () => ReturnType;
      unsetCode: () => ReturnType;
    };
  }
}

/**
 * Inline code. Tiptap's own Code mark has `excludes: '_'`, which forbids any other mark on
 * the same text, so `**bold `code`**` and `[`code`](url)` could not exist in the document.
 * This one allows them; everything else matches Tiptap's.
 */
export const CodeMark = Mark.create({
  name: 'code',
  code: true,
  exitable: true,
  parseHTML: () => [{ tag: 'code' }],
  renderHTML: ({ HTMLAttributes }) => ['code', mergeAttributes(HTMLAttributes), 0],
  addCommands() {
    return {
      setCode:
        () =>
        ({ commands }) =>
          commands.setMark(this.name),
      toggleCode:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
      unsetCode:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },
  addKeyboardShortcuts() {
    return { 'Mod-e': () => this.editor.commands.toggleCode() };
  },
  addInputRules() {
    return [
      markInputRule({
        find: (text) => {
          const match = /`([^`]+)`(?!`)$/.exec(text);
          if (!match) return null;
          if (match.index > 0 && text[match.index - 1] === '`') return null;
          return { index: match.index, text: match[0], replaceWith: match[1] };
        },
        type: this.type,
      }),
    ];
  },
  addPasteRules() {
    return [
      markPasteRule({
        find: (text) => {
          const out: { index: number; text: string; replaceWith: string }[] = [];
          const re = /`([^`]+)`(?!`)/g;
          let m: RegExpExecArray | null;
          while ((m = re.exec(text)) !== null) {
            if (m.index > 0 && text[m.index - 1] === '`') continue;
            out.push({ index: m.index, text: m[0], replaceWith: m[1] ?? '' });
          }
          return out;
        },
        type: this.type,
      }),
    ];
  },
});

/** `` `code` ``: a leaf in mdast (`inlineCode` has a value, not children). */
export const code = defineMark({
  name: 'code',
  mdast: 'inlineCode',
  toMark: () => ({ type: 'code' }),
  fromMark: (_mark, _children, text): InlineCode => ({ type: 'inlineCode', value: text }),
  tiptap: [CodeMark],
});

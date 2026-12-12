/**
 * The extension list the editor runs: everything from the markdown codec, with React node
 * views attached to `image`, `flow`, `rawMarkdown` and `rawInline` (names, attrs and schema stay the
 * codec's), plus editor-only behaviour that never touches the document (Mod-K, code labels,
 * upload placeholders).
 */
import { Extension, type AnyExtension, type Node } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import type { ComponentType } from 'react';
import { extensions as codecExtensions } from '@snapdoc/markdown';
import { AiSuggestion } from './ai/suggestion';
import { ImageView } from './ImageView';
import { UploadPlaceholders } from './imageInsert';
import { promptLink } from './link';
import { FlowBlockView } from './FlowView';
import { RawBlockView, RawInlineView } from './RawView';

const VIEWS: Record<string, { view: ComponentType<ReactNodeViewProps>; as?: string; className?: string }> = {
  image: { view: ImageView, as: 'span', className: 'image-node' },
  flow: { view: FlowBlockView },
  rawMarkdown: { view: RawBlockView },
  rawInline: { view: RawInlineView, as: 'span' },
};

function withView(ext: AnyExtension): AnyExtension {
  const entry = VIEWS[ext.name];
  if (!entry) return ext;
  const { view, as, className } = entry;
  return (ext as Node).extend({
    addNodeView() {
      return ReactNodeViewRenderer(view, { as, className });
    },
  });
}

/** Shows a fenced block's language in its corner via a `data-language` attribute (CSS draws it). */
const CodeLanguageLabel = Extension.create({
  name: 'codeLanguageLabel',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          decorations: ({ doc }) => {
            const decorations: Decoration[] = [];
            doc.descendants((node, pos) => {
              const language: unknown = node.attrs.language;
              if (node.type.name === 'codeBlock' && typeof language === 'string' && language) {
                decorations.push(Decoration.node(pos, pos + node.nodeSize, { 'data-language': language }));
              }
              return node.type.name === 'doc' || !node.isLeaf;
            });
            return DecorationSet.create(doc, decorations);
          },
        },
      }),
    ];
  },
});

const LinkShortcut = Extension.create({
  name: 'linkShortcut',
  addKeyboardShortcuts() {
    return {
      'Mod-k': () => {
        promptLink(this.editor);
        return true;
      },
    };
  },
});

export const editorExtensions: AnyExtension[] = [
  ...codecExtensions.map(withView),
  CodeLanguageLabel,
  LinkShortcut,
  UploadPlaceholders,
  // Editor-only: the AI suggestion decoration and Ctrl+J. Nothing here enters the document.
  AiSuggestion,
];

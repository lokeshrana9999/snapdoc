import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';

const KIND_LABEL: Record<string, string> = {
  html: 'HTML',
  definition: 'Link reference',
  footnoteDefinition: 'Footnote',
  footnoteReference: 'Footnote',
  linkReference: 'Reference link',
  imageReference: 'Reference image',
  yaml: 'Front matter',
};

const labelOf = (kind: string): string => KIND_LABEL[kind] ?? 'Raw markdown';

/** Markdown the editor keeps byte for byte but does not render: shown as muted source. */
export function RawBlockView({ node, selected }: ReactNodeViewProps) {
  const kind = String(node.attrs.kind ?? 'html');
  return (
    <NodeViewWrapper className={`raw-view${selected ? ' ProseMirror-selectednode' : ''}`} contentEditable={false} data-raw={kind}>
      <span className="raw-tag">{labelOf(kind)} (kept as written)</span>
      {String(node.attrs.source ?? '')}
    </NodeViewWrapper>
  );
}

export function RawInlineView({ node, selected }: ReactNodeViewProps) {
  const kind = String(node.attrs.kind ?? 'html');
  return (
    <NodeViewWrapper
      as="span"
      className={`raw-inline${selected ? ' ProseMirror-selectednode' : ''}`}
      contentEditable={false}
      title={`${labelOf(kind)} (kept as written)`}
    >
      {String(node.attrs.source ?? '')}
    </NodeViewWrapper>
  );
}

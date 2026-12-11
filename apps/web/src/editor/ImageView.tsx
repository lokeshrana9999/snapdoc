import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { imageNameFromSrc, type ImageName } from '@snapdoc/contracts';
import { AnnotatedImage, useEditVersion } from '../annotate';
import { useEditorEnv } from './EditorContext';

/** imageNameFromSrc throws on malformed percent-encoding; such a src just renders as a plain img. */
function localImageName(src: string): ImageName | null {
  try {
    return imageNameFromSrc(src);
  } catch {
    return null;
  }
}

function LocalImage({ name, alt, selected }: { name: ImageName; alt: string; selected: boolean }) {
  const env = useEditorEnv();
  const version = useEditVersion(env.docId, name);
  const open = () => env.editImage(name, alt);
  return (
    <NodeViewWrapper as="span" className={`image-view${selected ? ' is-selected' : ''}`} data-image-name={name}>
      <AnnotatedImage docId={env.docId} name={name} alt={alt} version={version} className="snap-image" onClick={open} />
      <button type="button" className="image-edit" onClick={open} contentEditable={false} aria-label={`Edit image ${alt || name}`}>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
        </svg>
        Edit
      </button>
    </NodeViewWrapper>
  );
}

/** Node view for the `image` node: annotated composite for local images, a plain img otherwise. */
export function ImageView({ node, selected }: ReactNodeViewProps) {
  const src = String(node.attrs.src ?? '');
  const alt = typeof node.attrs.alt === 'string' ? node.attrs.alt : '';
  const name = localImageName(src);
  if (name) return <LocalImage name={name} alt={alt} selected={selected} />;
  return (
    <NodeViewWrapper as="span" className={`image-view${selected ? ' is-selected' : ''}`}>
      <img src={src} alt={alt} title={typeof node.attrs.title === 'string' ? node.attrs.title : undefined} className="snap-image" loading="lazy" />
    </NodeViewWrapper>
  );
}

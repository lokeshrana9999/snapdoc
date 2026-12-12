import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type SyntheticEvent } from 'react';
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { imageNameFromSrc, type ImageName } from '@snapdoc/contracts';
import { AnnotatedImage, preloadImageEditor } from '../annotate';
import { Icon } from '../shell/Icon';
import { useEditorEnv } from './EditorContext';
import { nearObserver, notePlacement, scrollerOf } from './imageObservers';
import { SWAP_ACCEPT } from './swap/constants';
import { preloadSwapDialog } from './swap/loadSwapDialog';
import { requestSwap } from './swap/swapBus';
import './swap/swap.css';

/** Written on the element, not kept in state: a remote picture arriving must not render anything (the CSS reads it). */
const markLoaded = (e: SyntheticEvent<HTMLImageElement>): void => e.currentTarget.setAttribute('data-loaded', '');

/** imageNameFromSrc throws on malformed percent-encoding; such a src just renders as a plain img. */
function localImageName(src: string): ImageName | null {
  try {
    return imageNameFromSrc(src);
  } catch {
    return null;
  }
}

/**
 * Where the side note goes: 'side' when the editor column has room right of the capture for it,
 * 'below' otherwise (it measures the scrolling column, not the window: the sidebar and outline take
 * part of the width). The answer is written to the wrapper's `data-note` attribute, which editor.css
 * styles; every image of the tab shares one observer and one measuring pass (imageObservers.ts), so no
 * image reads layout or renders for it.
 */
function useNotePlacement(ref: { current: HTMLElement | null }): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    return notePlacement().observe(el, scrollerOf(el), (placement) => el.setAttribute('data-note', placement));
  }, [ref]);
}

/**
 * True once the image is within a few screens of the editor's viewport, and for good after that.
 * Planning and composing a screenshot (metadata, edit layer, decode, compose) waits for it, so opening
 * a document with 50 screenshots draws the ones you can see, not all 50.
 */
function useNearViewport(ref: { current: HTMLElement | null }): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (near || !el) return;
    return nearObserver().observe(el, scrollerOf(el), () => setNear(true));
  }, [ref, near]);
  return near;
}

function LocalImage({ name, alt, selected }: { name: ImageName; alt: string; selected: boolean }) {
  const env = useEditorEnv();
  const open = () => env.editImage(name, alt);
  const wrapper = useRef<HTMLElement | null>(null);
  useNotePlacement(wrapper);
  const near = useNearViewport(wrapper);
  const swapButton = useRef<HTMLButtonElement>(null);
  const swapInput = useRef<HTMLInputElement>(null);
  /** The picked file goes to the shell, which opens the "Swap screenshot" dialog; nothing is sent from here. */
  const onSwapFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // picking the same file again must fire change again
    if (file) requestSwap({ name, alt, file, opener: swapButton.current });
  };
  return (
    <NodeViewWrapper
      as="span"
      ref={wrapper}
      className={`image-view${selected ? ' is-selected' : ''}`}
      data-image-name={name}
      // Pressing on the capture opens the editor: start its chunk now (the Edit button does so on hover and focus).
      onPointerDownCapture={preloadImageEditor}
    >
      {near ? (
        // AnnotatedImage follows this image's published edits itself (one subscription, not two).
        <AnnotatedImage docId={env.docId} name={name} alt={alt} className="snap-image" onClick={open} />
      ) : (
        // The same opaque block AnnotatedImage shows while it plans: nothing of the screenshot is drawn.
        <div aria-busy="true" aria-label={alt} className="snap-image animate-pulse bg-neutral-100" style={{ aspectRatio: '16 / 9', width: '100%' }} />
      )}
      <span className="image-note" contentEditable={false}>
        <button
          type="button"
          className="t-btn image-edit"
          onClick={open}
          onPointerEnter={preloadImageEditor}
          onFocus={preloadImageEditor}
          contentEditable={false}
          aria-label={`Edit image ${alt || name}`}
        >
          <Icon name="edit" size={14} />
          Edit screenshot
        </button>
        <button
          type="button"
          ref={swapButton}
          className="t-btn image-swap"
          onClick={() => {
            preloadSwapDialog(); // the file picker takes a while: the dialog's code arrives meanwhile
            swapInput.current?.click();
          }}
          contentEditable={false}
          aria-label={`Swap image ${alt || name}`}
        >
          <Icon name="swap" size={14} />
          Swap image
        </button>
        <input
          ref={swapInput}
          type="file"
          accept={SWAP_ACCEPT}
          className="image-swap-input"
          tabIndex={-1}
          aria-hidden="true"
          contentEditable={false}
          onChange={onSwapFile}
        />
      </span>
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
      <img
        src={src}
        alt={alt}
        title={typeof node.attrs.title === 'string' ? node.attrs.title : undefined}
        // No dimensions are known for a picture on another site: editor.css holds a 16:9 box until
        // it loads (or fails), so the text below does not jump by the picture's height on arrival.
        className="snap-image snap-image--remote"
        loading="lazy"
        decoding="async"
        onLoad={markLoaded}
        onError={markLoaded}
      />
    </NodeViewWrapper>
  );
}

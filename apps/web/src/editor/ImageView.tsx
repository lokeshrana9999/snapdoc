import { useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { imageNameFromSrc, type ImageName } from '@snapdoc/contracts';
import { AnnotatedImage, useEditVersion } from '../annotate';
import { Icon } from '../shell/Icon';
import { useEditorEnv } from './EditorContext';
import { SWAP_ACCEPT } from './swap/swap';
import { requestSwap } from './swap/swapBus';
import './swap/swap.css';

/** The side note is 182 px wide and sits 30 px to the right of the capture (see editor.css). */
const NOTE_WIDTH = 182;
const NOTE_GAP = 30;
/** At and below this window width the note always folds beneath the capture. */
const FOLD_AT = 1000;
const EDGE_MARGIN = 12;

/** imageNameFromSrc throws on malformed percent-encoding; such a src just renders as a plain img. */
function localImageName(src: string): ImageName | null {
  try {
    return imageNameFromSrc(src);
  } catch {
    return null;
  }
}

function scrollParentOf(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return node;
  }
  return null;
}

/**
 * 'side' when the editor column has room right of the capture for the note, 'below' otherwise.
 * It measures the scrolling column, not the window: the sidebar and outline take part of the width.
 */
function useNotePlacement(ref: { current: HTMLElement | null }): 'side' | 'below' {
  const [placement, setPlacement] = useState<'side' | 'below'>('below');
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const scroller = scrollParentOf(el);
    const measure = () => {
      const box = el.getBoundingClientRect();
      const right = scroller ? scroller.getBoundingClientRect().left + scroller.clientLeft + scroller.clientWidth : window.innerWidth;
      const fits = window.innerWidth > FOLD_AT && right - box.right >= NOTE_GAP + NOTE_WIDTH + EDGE_MARGIN;
      setPlacement(fits ? 'side' : 'below');
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (scroller) observer.observe(scroller);
    return () => observer.disconnect();
  }, [ref]);
  return placement;
}

function LocalImage({ name, alt, selected }: { name: ImageName; alt: string; selected: boolean }) {
  const env = useEditorEnv();
  const version = useEditVersion(env.docId, name);
  const open = () => env.editImage(name, alt);
  const wrapper = useRef<HTMLElement | null>(null);
  const placement = useNotePlacement(wrapper);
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
      data-note={placement}
    >
      <AnnotatedImage docId={env.docId} name={name} alt={alt} version={version} className="snap-image" onClick={open} />
      <span className="image-note" contentEditable={false}>
        <button type="button" className="t-btn image-edit" onClick={open} contentEditable={false} aria-label={`Edit image ${alt || name}`}>
          <Icon name="edit" size={14} />
          Edit screenshot
        </button>
        <button
          type="button"
          ref={swapButton}
          className="t-btn image-swap"
          onClick={() => swapInput.current?.click()}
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
      <img src={src} alt={alt} title={typeof node.attrs.title === 'string' ? node.attrs.title : undefined} className="snap-image" loading="lazy" />
    </NodeViewWrapper>
  );
}

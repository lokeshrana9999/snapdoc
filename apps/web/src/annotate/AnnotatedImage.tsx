/**
 * An image as the document shows it: the plain original when it has no edits, otherwise the
 * composite from compose() (the same draw functions as the editor) at display resolution.
 *
 * The original is never shown while the layer is unknown or when compositing fails: a
 * redacted screenshot must not show its unredacted pixels, not even briefly.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type CSSProperties } from 'react';
import { compose, isEmptyLayer, outputWindow } from '@snapdoc/annotate';
import type { DocId, EditLayer, ImageName } from '@snapdoc/contracts';
import { getEdit, imageUrl } from '../api';
import { getPublishedEdit, useEditVersion } from './editVersion';
import { whenWritesSettled, writeKey } from './saveLayer';
import { createDomCanvas, getImageInfo, loadAssets, type ImageAssets } from './useImageAssets';

export interface AnnotatedImageProps {
  docId: DocId;
  name: ImageName;
  alt?: string;
  className?: string;
  /** Extra cache-bust for callers that know the layer changed elsewhere. */
  version?: number;
  onClick?(): void;
}

type Plan =
  | { kind: 'loading' }
  | { kind: 'plain'; width: number; height: number }
  | { kind: 'composite'; assets: ImageAssets; layer: EditLayer }
  | { kind: 'error'; message: string };

async function planFor(docId: DocId, name: ImageName, publishedVersion: number): Promise<Plan> {
  const info = await getImageInfo(docId, name);
  const published = getPublishedEdit(docId, name);
  let layer: EditLayer | null;
  if (published && published.version === publishedVersion && publishedVersion > 0) layer = published.layer;
  else if (info.editSha === null) layer = null;
  else {
    await whenWritesSettled(writeKey(docId, name)); // never read a layer an editor is still writing
    layer = await getEdit(docId, name);
  }
  // A layer drawn on other pixels would land in the wrong place: show the original.
  if (!layer || isEmptyLayer(layer) || layer.source.sha256 !== info.sha256) {
    return { kind: 'plain', width: info.width, height: info.height };
  }
  return { kind: 'composite', assets: await loadAssets(docId, info), layer };
}

function clickable(onClick: (() => void) | undefined) {
  if (!onClick) return {};
  return {
    onClick,
    role: 'button' as const,
    tabIndex: 0,
    style: { cursor: 'pointer' } as CSSProperties,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onClick();
      }
    },
  };
}

function ErrorPlaceholder({ message, alt, className, onRetry }: { message: string; alt?: string; className?: string; onRetry(): void }) {
  return (
    <div role="img" aria-label={alt} className={`${className ?? ''} flex flex-col items-center gap-2 bg-neutral-100 p-6 text-sm text-neutral-600`}>
      <span>Couldn't show this image: {message}</span>
      <button type="button" onClick={onRetry} className="rounded-md border border-neutral-300 bg-white px-3 py-1 text-neutral-800 hover:bg-neutral-50">
        Retry
      </button>
    </div>
  );
}

interface CanvasProps {
  assets: ImageAssets;
  layer: EditLayer;
  alt?: string;
  className?: string;
  onClick?(): void;
  onFail(message: string): void;
}

function CompositeCanvas({ assets, layer, alt, className, onClick, onFail }: CanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [cssWidth, setCssWidth] = useState(0);
  const win = outputWindow(layer, assets.info.width, assets.info.height);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const ro = new ResizeObserver(([entry]) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setCssWidth(Math.round(entry?.contentRect.width ?? 0)));
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas || cssWidth <= 0) return;
    try {
      const dpr = window.devicePixelRatio || 1;
      const scale = Math.min(1, (cssWidth * dpr) / win.w);
      const out = compose({
        image: assets.image,
        source: assets.env.source,
        env: assets.env,
        layer,
        scale,
        createCanvas: createDomCanvas,
      });
      canvas.width = out.width;
      canvas.height = out.height;
      canvas.getContext('2d')?.drawImage(out as HTMLCanvasElement, 0, 0);
    } catch (e) {
      onFail(e instanceof Error ? e.message : String(e));
    }
  }, [assets, layer, cssWidth, win.w, onFail]);

  const extra = clickable(onClick);
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={alt}
      {...extra}
      className={className}
      style={{ ...extra.style, display: 'block', width: '100%', maxWidth: win.w, height: 'auto', aspectRatio: `${win.w} / ${win.h}` }}
    />
  );
}

function Composite(props: Omit<CanvasProps, 'onFail'>) {
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // New layer or pixels: try again from a clean canvas.
  useEffect(() => setFailure(null), [props.assets, props.layer]);
  if (failure !== null) {
    return <ErrorPlaceholder message={failure} alt={props.alt} className={props.className} onRetry={() => (setFailure(null), setAttempt((n) => n + 1))} />;
  }
  return <CompositeCanvas key={attempt} {...props} onFail={setFailure} />;
}

export function AnnotatedImage({ docId, name, alt, className, version = 0, onClick }: AnnotatedImageProps) {
  const editVersion = useEditVersion(docId, name);
  const [attempt, setAttempt] = useState(0);
  const key = `${docId}/${name}`;
  // Kept across refreshes of the same image so a save swaps pixels in place, never blanks;
  // dropped when the component is pointed at another image.
  const [state, setState] = useState<{ key: string; plan: Plan }>({ key, plan: { kind: 'loading' } });
  const plan: Plan = state.key === key ? state.plan : { kind: 'loading' };

  useEffect(() => {
    let live = true;
    planFor(docId, name, editVersion)
      .then((p) => live && setState({ key, plan: p }))
      .catch((e: unknown) => live && setState({ key, plan: { kind: 'error', message: e instanceof Error ? e.message : String(e) } }));
    return () => {
      live = false;
    };
  }, [docId, name, key, editVersion, version, attempt]);

  if (plan.kind === 'plain') {
    return (
      <img
        src={imageUrl(docId, name)}
        alt={alt ?? ''}
        width={plan.width}
        height={plan.height}
        loading="lazy"
        decoding="async"
        className={className}
        {...clickable(onClick)}
      />
    );
  }
  if (plan.kind === 'composite') {
    return <Composite assets={plan.assets} layer={plan.layer} alt={alt} className={className} onClick={onClick} />;
  }
  if (plan.kind === 'error') {
    return <ErrorPlaceholder message={plan.message} alt={alt} className={className} onRetry={() => setAttempt((n) => n + 1)} />;
  }
  return <div aria-busy="true" aria-label={alt} className={`${className ?? ''} animate-pulse bg-neutral-100`} style={{ aspectRatio: '16 / 9', width: '100%' }} />;
}

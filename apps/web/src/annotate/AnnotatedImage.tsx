/**
 * An image as the document shows it: the plain original when it has no edits, otherwise the
 * composite from compose() (the same draw functions as the editor) at display resolution.
 *
 * The original is never shown while the layer is unknown: a redacted screenshot must not
 * flash its unredacted pixels before the edits arrive.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type CSSProperties } from 'react';
import { compose, isEmptyLayer, outputWindow } from '@snapdoc/annotate';
import type { DocId, EditLayer, ImageName } from '@snapdoc/contracts';
import { getEdit, imageUrl } from '../api';
import { getPublishedEdit, useEditVersion } from './editVersion';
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
  else layer = await getEdit(docId, name);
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

function Composite({ assets, layer, alt, className, onClick }: { assets: ImageAssets; layer: EditLayer; alt?: string; className?: string; onClick?(): void }) {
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
  }, [assets, layer, cssWidth, win.w]);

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

export function AnnotatedImage({ docId, name, alt, className, version = 0, onClick }: AnnotatedImageProps) {
  const editVersion = useEditVersion(docId, name);
  const [attempt, setAttempt] = useState(0);
  // Kept across refreshes so a re-render after a save swaps pixels in place, never blanks.
  const [plan, setPlan] = useState<Plan>({ kind: 'loading' });

  useEffect(() => {
    let live = true;
    planFor(docId, name, editVersion)
      .then((p) => live && setPlan(p))
      .catch((e: unknown) => live && setPlan({ kind: 'error', message: e instanceof Error ? e.message : String(e) }));
    return () => {
      live = false;
    };
  }, [docId, name, editVersion, version, attempt]);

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
    return (
      <div role="img" aria-label={alt} className={`${className ?? ''} flex flex-col items-center gap-2 bg-neutral-100 p-6 text-sm text-neutral-600`}>
        <span>Couldn't load this image: {plan.message}</span>
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className="rounded-md border border-neutral-300 bg-white px-3 py-1 text-neutral-800 hover:bg-neutral-50">
          Retry
        </button>
      </div>
    );
  }
  return <div aria-busy="true" aria-label={alt} className={`${className ?? ''} animate-pulse bg-neutral-100`} style={{ aspectRatio: '16 / 9', width: '100%' }} />;
}

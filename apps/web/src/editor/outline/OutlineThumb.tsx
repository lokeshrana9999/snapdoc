import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DocId, EditLayer, ImageName } from '@snapdoc/contracts';
import { imageUrl } from '../../api';
import { useEditVersion } from '../../annotate/editVersion';
import { createDomCanvas, type ImageAssets } from '../../annotate/useImageAssets';
import { planThumb, renderThumb, thumbAspect, thumbName, THUMB_CSS_WIDTH, type ThumbPlan } from './thumb';

/** True once the element has come near the viewport (or at once where there is no IntersectionObserver). */
function useNearViewport(): [boolean, (el: HTMLElement | null) => void | (() => void)] {
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  const ref = useCallback(
    (el: HTMLElement | null) => {
      if (!el || near) return;
      const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      }, { rootMargin: '200px' });
      io.observe(el);
      return () => io.disconnect();
    },
    [near],
  );
  return [near, ref];
}

function CompositeThumb({ assets, layer }: { assets: ImageAssets; layer: EditLayer }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    try {
      const out = renderThumb(assets, layer, THUMB_CSS_WIDTH, window.devicePixelRatio || 1, createDomCanvas);
      canvas.width = out.width;
      canvas.height = out.height;
      canvas.getContext('2d')?.drawImage(out as HTMLCanvasElement, 0, 0);
      setFailed(false);
    } catch {
      setFailed(true); // nothing is drawn: a failed composite never falls back to the original
    }
  }, [assets, layer]);
  if (failed) return null;
  return <canvas ref={ref} className="snap-ol-thumb" aria-hidden="true" style={{ aspectRatio: thumbAspect(assets, layer) }} />;
}

type Settled = { key: string; plan: ThumbPlan | null };

function Thumb({ docId, name }: { docId: DocId; name: ImageName }) {
  const editVersion = useEditVersion(docId, name);
  const [near, hostRef] = useNearViewport();
  // The plan belongs to one image at one edit version; anything older is dropped, never shown.
  const key = `${docId}/${name}@${editVersion}`;
  const [settled, setSettled] = useState<Settled | null>(null);

  useEffect(() => {
    if (!near) return;
    let live = true;
    planThumb(docId, name, editVersion)
      .then((plan) => live && setSettled({ key, plan }))
      .catch(() => live && setSettled({ key, plan: null }));
    return () => {
      live = false;
    };
  }, [near, docId, name, editVersion, key]);

  const plan = settled?.key === key ? settled.plan : undefined;
  if (plan === null) return null; // the layer could not be read or drawn: no image at all
  if (plan === undefined) {
    // Loading: reserve the box, show no pixels.
    return <span ref={hostRef} className="snap-ol-thumb" aria-hidden="true" style={{ aspectRatio: '16 / 9' }} />;
  }
  if (plan.kind === 'plain') {
    return <img className="snap-ol-thumb" src={imageUrl(docId, name)} width={plan.width} height={plan.height} alt="" loading="lazy" decoding="async" />;
  }
  return <CompositeThumb assets={plan.assets} layer={plan.layer} />;
}

/** The first screenshot under a heading, as the document shows it (edits applied), or nothing. */
export const OutlineThumb = memo(function OutlineThumb({ docId, src }: { docId: DocId; src: string | null }) {
  const name = thumbName(src);
  return name ? <Thumb docId={docId} name={name} /> : null;
});

/**
 * "Swap screenshot": compare the current screenshot (with its marks) with the new one (with the
 * marks carried onto it) before anything is written.
 *
 * Opening it uploads the chosen file through the normal image upload (content-addressed, so the
 * old original is never touched) and reads the old layer. Nothing else leaves this tab until
 * Replace: Cancel and Escape send nothing, and the uploaded file simply stays stored, unused.
 *
 * Motion: the two views sit in one fixed frame and switch with an opacity transition over 240 ms
 * (`--swap-fade`, `--t-ease`); the frame never changes size, so the marks stay where they are.
 * The global reduced-motion rule zeroes the transition, so the switch is instant.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { compose, emptyLayer, outputWindow } from '@snapdoc/annotate';
import type { DocId, EditLayer, ImageName, ReplaceImageRequest, ReplaceImageResponse } from '@snapdoc/contracts';
import { getEdit, uploadImage } from '../../api';
import { whenWritesSettled, writeKey } from '../../annotate/saveLayer';
import { createDomCanvas, getImageInfo, loadAssets, type ImageAssets } from '../../annotate/useImageAssets';
import { Icon } from '../../shell/Icon';
import {
  ASPECT_CAUTION,
  buildReplaceRequest,
  canCancel,
  canReplace,
  initialSwapState,
  NOTHING_CHANGES_NOTE,
  offImageText,
  planSwap,
  PLACEMENTS,
  replan,
  SAME_IMAGE_NOTE,
  sourceOf,
  swapReducer,
  validateSwapFile,
  type Placement,
} from './swap';
import type { SwapRequest } from './swapBus';
import './swap.css';

export interface SwapDialogProps {
  docId: DocId;
  request: SwapRequest;
  /**
   * Write the swap. The shell sends what was typed first, then calls `build` with the saved
   * revision, posts the request and loads the result into the editor. Null: the document was
   * closed meanwhile (nothing to show).
   */
  replace(name: ImageName, build: (baseRev: number) => ReplaceImageRequest): Promise<ReplaceImageResponse | null>;
  onClose(): void;
}

type View = 'old' | 'new';
type Assets = { old: ImageAssets; next: ImageAssets };

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])';
/** Longest preview side drawn, in CSS px; the frame itself is capped by the viewport. */
const PREVIEW_PX = 960;

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const markCount = (layer: EditLayer | null): number => layer?.items.length ?? 0;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One of the two pictures, drawn by the same compositor as the document (marks, crop and all). */
function PreviewCanvas({ assets, layer, label }: { assets: ImageAssets; layer: EditLayer | null; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const drawn = useMemo(() => layer ?? emptyLayer(sourceOf(assets.info)), [layer, assets.info]);
  const win = outputWindow(drawn, assets.info.width, assets.info.height);

  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    try {
      const dpr = window.devicePixelRatio || 1;
      const scale = Math.min(1, (PREVIEW_PX * dpr) / win.w);
      const out = compose({
        image: assets.image,
        source: assets.env.source,
        env: assets.env,
        layer: drawn,
        scale,
        createCanvas: createDomCanvas,
      });
      canvas.width = out.width;
      canvas.height = out.height;
      canvas.getContext('2d')?.drawImage(out as HTMLCanvasElement, 0, 0);
      setFailure(null);
    } catch (e) {
      setFailure(messageOf(e));
    }
  }, [assets, drawn, win.w]);

  if (failure !== null) return <p className="swap-fail" role="img" aria-label={label}>Could not draw this preview: {failure}</p>;
  return <canvas ref={ref} role="img" aria-label={label} className="swap-canvas" width={1} height={1} />;
}

function Pending({ text }: { text: string }) {
  return (
    <p className="swap-pending" aria-busy="true">
      <Icon name="clock" size={15} /> {text}
    </p>
  );
}

/** Put focus back on the Swap image button (the editor may have remounted around it). */
function restoreFocus(opener: HTMLElement | null, name: ImageName): void {
  const find = (): HTMLElement | null => {
    if (opener?.isConnected) return opener;
    return Array.from(document.querySelectorAll<HTMLElement>('.image-view[data-image-name] .image-swap')).find(
      (el) => el.closest('.image-view')?.getAttribute('data-image-name') === name,
    ) ?? null;
  };
  let frames = 0;
  const attempt = () => {
    const target = find();
    if (target && !target.hasAttribute('disabled')) target.focus({ preventScroll: true });
    else if (++frames < 40) requestAnimationFrame(attempt);
  };
  attempt();
}

export function SwapDialog({ docId, request, replace, onClose }: SwapDialogProps) {
  const { name, alt, file, opener } = request;
  const [state, dispatch] = useReducer(swapReducer, initialSwapState);
  const [assets, setAssets] = useState<Assets | null>(null);
  const [view, setView] = useState<View>('new');
  const [localError, setLocalError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const stateRef = useRef(state);
  stateRef.current = state;
  const returnName = useRef<ImageName>(name);
  const { plan } = state;

  // Load: the old image and its layer, then the new file (uploaded as a normal image), then the plan.
  useEffect(() => {
    let live = true;
    setAssets(null);
    (async () => {
      const invalid = validateSwapFile(file);
      if (invalid) throw new Error(invalid);
      const from = await getImageInfo(docId, name);
      await whenWritesSettled(writeKey(docId, name)); // never read a layer an editor is still writing
      const [stored, to] = await Promise.all([getEdit(docId, name), uploadImage(docId, file)]);
      const [old, next] = await Promise.all([loadAssets(docId, from), loadAssets(docId, to)]);
      const made = planSwap({ from, to, layer: stored });
      if (!live) return;
      setAssets({ old, next });
      dispatch({ type: 'loaded', plan: made });
    })().catch((e: unknown) => live && dispatch({ type: 'loadFailed', message: messageOf(e) }));
    return () => {
      live = false;
    };
  }, [docId, name, file, state.attempt]);

  // Modal: the page behind takes no keys or focus; focus returns to the Swap image button on the way out.
  useEffect(() => {
    alive.current = true;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const app = document.getElementById('root');
    const wasInert = app?.hasAttribute('inert') ?? false;
    app?.setAttribute('inert', '');
    root.current?.focus({ preventScroll: true });
    return () => {
      alive.current = false;
      document.body.style.overflow = overflow;
      if (!wasInert) app?.removeAttribute('inert');
      restoreFocus(opener, returnName.current);
    };
  }, [opener]);

  const cancel = useCallback(() => {
    if (canCancel(stateRef.current)) onClose();
  }, [onClose]);

  // Escape cancels; "o" switches between the old and the new picture.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      } else if ((e.key === 'o' || e.key === 'O') && !e.ctrlKey && !e.metaKey && !e.altKey && stateRef.current.plan) {
        e.preventDefault();
        setView((v) => (v === 'old' ? 'new' : 'old'));
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [cancel]);

  // Tab stays inside the dialog.
  const trapTab = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab' || !root.current) return;
    const items = Array.from(root.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === root.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const pick = (placement: Placement) => {
    if (!plan) return;
    try {
      dispatch({ type: 'placementPicked', plan: plan.placement === placement ? plan : replan(plan, placement) });
      setLocalError(null);
    } catch (e) {
      setLocalError(`Could not move the marks: ${messageOf(e)}`);
    }
  };

  const submit = async () => {
    if (!plan || !canReplace(state)) return;
    dispatch({ type: 'submit' });
    try {
      const response = await replace(name, (baseRev) => buildReplaceRequest(plan, baseRev));
      returnName.current = response?.replace.to ?? name;
      if (!alive.current) return;
      dispatch({ type: 'submitted' });
      onClose();
    } catch (e) {
      if (alive.current) dispatch({ type: 'submitFailed', message: messageOf(e) });
    }
  };

  const busy = state.phase === 'submitting';
  const loaded = plan !== null && assets !== null;
  const outside = plan?.result ? offImageText(plan.result.offImage) : null;
  const needsLook = plan?.needsConfirmation === true;
  const oldMarks = markCount(plan?.oldLayer ?? null);
  const newMarks = markCount(plan?.result?.layer ?? null);
  const shown = (v: View) => view === v;

  return createPortal(
    <div className="swap-root">
      <div className="swap-veil" aria-hidden="true" />
      <div
        ref={root}
        role="dialog"
        aria-modal="true"
        aria-label="Swap screenshot"
        aria-busy={busy || state.phase === 'picking' ? 'true' : undefined}
        tabIndex={-1}
        onKeyDown={trapTab}
        className="swap-card t-card t-rise"
        data-phase={state.phase}
      >
        <header className="swap-head">
          <h2 className="t-step">Swap screenshot</h2>
          <p className="t-meta">{alt || name}</p>
        </header>

        {state.phase === 'picking' && <Pending text="Uploading the new screenshot and placing the marks…" />}

        {loaded && (
          <section className="swap-body" aria-label="Preview">
            <div className="swap-toolbar">
              <div role="group" aria-label="Show" className="swap-toggle">
                <button type="button" className="t-btn t-line" aria-pressed={shown('old')} onClick={() => setView('old')}>
                  Old
                </button>
                <button type="button" className="t-btn t-line" aria-pressed={shown('new')} onClick={() => setView('new')}>
                  New
                </button>
              </div>
              <span className="t-meta">
                Press <kbd className="snap-kbd">o</kbd> to switch. Current: {plural(oldMarks, 'mark')}. New: {plural(newMarks, 'mark')}.
              </span>
            </div>

            <div className="swap-stage" data-view={view}>
              <div className="swap-layer" data-layer="old" data-on={shown('old')} aria-hidden={!shown('old')}>
                <PreviewCanvas assets={assets.old} layer={plan.oldLayer} label={`Current screenshot, ${plural(oldMarks, 'mark')}`} />
              </div>
              <div className="swap-layer" data-layer="new" data-on={shown('new')} aria-hidden={!shown('new')}>
                <PreviewCanvas
                  assets={assets.next}
                  layer={plan.result?.layer ?? null}
                  label={`New screenshot, ${plural(newMarks, 'mark')}`}
                />
              </div>
            </div>

            {plan.same && <p className="swap-line" data-tone="caution"><Icon name="alert" size={15} /> {SAME_IMAGE_NOTE}</p>}
            {plan.aspectChanged && plan.result && (
              <p className="swap-line" data-tone="caution" role="status">
                <Icon name="alert" size={15} /> {ASPECT_CAUTION}
              </p>
            )}
            {outside && (
              <p className="swap-line" data-tone="caution" data-testid="swap-outside">
                <Icon name="alert" size={15} /> {outside}
              </p>
            )}

            {needsLook && (
              <div className="swap-confirm">
                <div role="radiogroup" aria-label="Placement" className="swap-choices">
                  {PLACEMENTS.map((p) => (
                    <label key={p.value} className="swap-choice" title={p.hint}>
                      <input
                        type="radio"
                        name="swap-placement"
                        value={p.value}
                        checked={plan.placement === p.value}
                        onChange={() => pick(p.value)}
                        onClick={() => pick(p.value)}
                      />
                      <span>{p.label}</span>
                    </label>
                  ))}
                </div>
                <label className="swap-choice swap-looks">
                  <input type="checkbox" checked={state.looksRight} onChange={(e) => dispatch({ type: 'looksRight', checked: e.target.checked })} />
                  <span>Looks right</span>
                </label>
              </div>
            )}
          </section>
        )}

        {(state.error || localError) && (
          <p className="swap-line" data-tone="danger" role="alert">
            <Icon name="alert" size={15} /> {state.error ?? localError}
            {state.phase === 'failed' && (
              <button type="button" className="t-btn t-line swap-retry" onClick={() => dispatch({ type: 'retry' })}>
                Try again
              </button>
            )}
          </p>
        )}

        <p className="t-meta swap-note">{NOTHING_CHANGES_NOTE}</p>

        <footer className="swap-foot">
          <button type="button" className="t-btn t-line" onClick={cancel} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="t-btn t-primary" disabled={!canReplace(state)} onClick={() => void submit()}>
            {busy ? 'Replacing…' : 'Replace'}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

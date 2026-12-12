import { describe, expect, it, vi } from 'vitest';
import { MAX_IMAGE_BYTES, type EditLayer, type ImageInfo, type ReplaceImageResponse } from '@snapdoc/contracts';
import {
  aspectDiffers,
  asRestoreResult,
  buildReplaceRequest,
  canCancel,
  canReplace,
  carriedLayer,
  defaultPlacement,
  initialSwapState,
  isConfirmed,
  offImageText,
  planSwap,
  replan,
  swapReducer,
  validateSwapFile,
  type Reproject,
  type SwapEvent,
  type SwapPlan,
  type SwapState,
} from './swap';

const sha = (c: string) => c.repeat(64);

function info(name: string, c: string, width: number, height: number): ImageInfo {
  return { name, src: `./images/${name}`, width, height, sha256: sha(c), editSha: null };
}

const OLD = info('aaaaaaaaaaaaaaaa.png', 'a', 1200, 800);
const SAME_SHAPE = info('bbbbbbbbbbbbbbbb.png', 'b', 2400, 1600);
const TALLER = info('cccccccccccccccc.png', 'c', 1200, 1200);

function layerOn(source: ImageInfo, items = 2): EditLayer {
  return {
    schema: 1,
    source: { sha256: source.sha256, width: source.width, height: source.height },
    crop: null,
    items: Array.from({ length: items }, (_, i) => ({ id: `i${i}`, type: 'rect', box: { x: 10, y: 10, w: 50, h: 40 } })),
  };
}

/** A stand-in for reprojectLayer: same items, new source, aspect rule of 0.5 %. */
const fake = vi.fn<Reproject>((layer, to, placement) => {
  const ra = layer.source.width / layer.source.height;
  const rb = to.width / to.height;
  return {
    layer: { ...layer, source: { ...to }, items: layer.items.map((i) => ({ ...i, placement })) },
    aspectChanged: Math.abs(ra - rb) / ra > 0.005,
    offImage: placement === 'fill' ? ['i0'] : [],
  };
});

describe('validateSwapFile', () => {
  it('takes PNG, JPEG and WebP', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/webp']) expect(validateSwapFile({ type, size: 10 })).toBeNull();
  });
  it('rejects other types, empty files and files over the upload limit', () => {
    expect(validateSwapFile({ type: 'image/gif', size: 10 })).toMatch(/PNG, JPEG or WebP/);
    expect(validateSwapFile({ type: 'application/pdf', size: 10 })).toMatch(/PNG, JPEG or WebP/);
    expect(validateSwapFile({ type: '', size: 10 })).toMatch(/PNG, JPEG or WebP/);
    expect(validateSwapFile({ type: 'image/png', size: 0 })).toMatch(/empty/);
    expect(validateSwapFile({ type: 'image/png', size: MAX_IMAGE_BYTES + 1 })).toMatch(/larger than 25 MB/);
  });
});

describe('placement defaults', () => {
  it('stretch when the shape is unchanged, fit otherwise', () => {
    expect(defaultPlacement(false)).toBe('stretch');
    expect(defaultPlacement(true)).toBe('fit');
  });
  it('treats ratios within 0.5 % as the same shape', () => {
    expect(aspectDiffers({ width: 1200, height: 800 }, { width: 2400, height: 1600 })).toBe(false);
    expect(aspectDiffers({ width: 1200, height: 800 }, { width: 1203, height: 800 })).toBe(false);
    expect(aspectDiffers({ width: 1200, height: 800 }, { width: 1210, height: 800 })).toBe(true);
    expect(aspectDiffers({ width: 1200, height: 800 }, { width: 1200, height: 1200 })).toBe(true);
  });
});

describe('carriedLayer', () => {
  it('keeps a layer drawn on this image', () => {
    const layer = layerOn(OLD);
    expect(carriedLayer(layer, OLD)).toBe(layer);
  });
  it('drops a missing, empty or stale layer (the document shows the plain original then)', () => {
    expect(carriedLayer(null, OLD)).toBeNull();
    expect(carriedLayer(layerOn(OLD, 0), OLD)).toBeNull();
    expect(carriedLayer(layerOn(SAME_SHAPE), OLD)).toBeNull();
  });
  it('keeps a layer that only crops', () => {
    const cropped: EditLayer = { ...layerOn(OLD, 0), crop: { x: 10, y: 10, w: 100, h: 100 } };
    expect(carriedLayer(cropped, OLD)).toBe(cropped);
  });
});

describe('planSwap', () => {
  it('same shape: stretch, no confirmation, marks moved onto the new source', () => {
    fake.mockClear();
    const plan = planSwap({ from: OLD, to: SAME_SHAPE, layer: layerOn(OLD), reproject: fake });
    expect(plan.placement).toBe('stretch');
    expect(plan.aspectChanged).toBe(false);
    expect(plan.needsConfirmation).toBe(false);
    expect(plan.result?.layer.source.sha256).toBe(SAME_SHAPE.sha256);
    expect(fake).toHaveBeenCalledTimes(1);
  });

  it('changed shape: fit by default, confirmation required', () => {
    fake.mockClear();
    const plan = planSwap({ from: OLD, to: TALLER, layer: layerOn(OLD), reproject: fake });
    expect(plan.placement).toBe('fit');
    expect(plan.aspectChanged).toBe(true);
    expect(plan.needsConfirmation).toBe(true);
    expect(fake.mock.calls.map((c) => c[2])).toEqual(['stretch', 'fit']);
    expect(plan.result?.layer.items[0]).toMatchObject({ placement: 'fit' });
  });

  it('an explicit placement is used as given', () => {
    fake.mockClear();
    const plan = planSwap({ from: OLD, to: TALLER, layer: layerOn(OLD), placement: 'fill', reproject: fake });
    expect(plan.placement).toBe('fill');
    expect(plan.needsConfirmation).toBe(true);
    expect(plan.result?.offImage).toEqual(['i0']);
    expect(fake).toHaveBeenCalledTimes(1);
  });

  it('no marks: nothing to carry and nothing to confirm, even when the shape changed', () => {
    fake.mockClear();
    const plan = planSwap({ from: OLD, to: TALLER, layer: null, reproject: fake });
    expect(plan.result).toBeNull();
    expect(plan.oldLayer).toBeNull();
    expect(plan.aspectChanged).toBe(true);
    expect(plan.needsConfirmation).toBe(false);
    expect(plan.placement).toBe('fit');
    expect(fake).not.toHaveBeenCalled();
  });

  it('flags the same bytes', () => {
    const plan = planSwap({ from: OLD, to: { ...OLD }, layer: layerOn(OLD), reproject: fake });
    expect(plan.same).toBe(true);
  });

  it('a reprojection that throws surfaces to the caller', () => {
    const boom: Reproject = () => {
      throw new Error('reprojectLayer: not implemented');
    };
    expect(() => planSwap({ from: OLD, to: SAME_SHAPE, layer: layerOn(OLD), reproject: boom })).toThrow(/not implemented/);
  });
});

describe('replan', () => {
  it('reprojects from the OLD layer with the new placement', () => {
    const plan = planSwap({ from: OLD, to: TALLER, layer: layerOn(OLD), reproject: fake });
    fake.mockClear();
    const next = replan(plan, 'fill', fake);
    expect(next.placement).toBe('fill');
    expect(fake).toHaveBeenCalledWith(plan.oldLayer, { sha256: TALLER.sha256, width: 1200, height: 1200 }, 'fill');
    expect(next.result?.offImage).toEqual(['i0']);
    expect(plan.placement).toBe('fit'); // the earlier plan is untouched
  });
  it('without marks only the placement changes', () => {
    fake.mockClear();
    const plan = planSwap({ from: OLD, to: TALLER, layer: null, reproject: fake });
    expect(replan(plan, 'stretch', fake).placement).toBe('stretch');
    expect(fake).not.toHaveBeenCalled();
  });
});

describe('offImageText', () => {
  it('says nothing when every mark is inside, and counts otherwise', () => {
    expect(offImageText([])).toBeNull();
    expect(offImageText(['a'])).toBe('1 mark falls outside the new screenshot.');
    expect(offImageText(['a', 'b', 'c'])).toBe('3 marks fall outside the new screenshot.');
  });
});

describe('buildReplaceRequest', () => {
  it('carries the new name, the reprojected layer and the saved revision', () => {
    const plan = planSwap({ from: OLD, to: SAME_SHAPE, layer: layerOn(OLD), reproject: fake });
    const request = buildReplaceRequest(plan, 7);
    expect(request).toEqual({ to: SAME_SHAPE.name, layer: plan.result!.layer, baseRev: 7 });
    expect(request.layer?.source.sha256).toBe(SAME_SHAPE.sha256);
  });
  it('sends layer null when the old image had no marks', () => {
    const plan = planSwap({ from: OLD, to: SAME_SHAPE, layer: null, reproject: fake });
    expect(buildReplaceRequest(plan, 0)).toEqual({ to: SAME_SHAPE.name, layer: null, baseRev: 0 });
  });
  it('refuses a layer that is not on the new pixels', () => {
    const plan = planSwap({ from: OLD, to: SAME_SHAPE, layer: layerOn(OLD), reproject: fake });
    const bad: SwapPlan = { ...plan, result: { ...plan.result!, layer: layerOn(OLD) } };
    expect(() => buildReplaceRequest(bad, 1)).toThrow(/not moved onto the new screenshot/);
  });
});

describe('asRestoreResult', () => {
  it('has the shape of a restore, with the new image holding the layer that was sent', () => {
    const layer = layerOn(SAME_SHAPE);
    const version = {
      id: 'v2', docId: 'doc', kind: 'manual' as const, label: 'Replaced screenshot', createdAt: '2026-12-12T10:00:00.000Z',
      manifestSha: sha('d'), parentId: null, hasImages: true, stats: null,
    };
    const response: ReplaceImageResponse = {
      rev: 5,
      updatedAt: '2026-12-12T10:00:00.000Z',
      markdown: '![](./images/new.png)',
      version,
      undoVersionId: 'v1',
      replace: { from: OLD.name, to: SAME_SHAPE.name, fromSha: OLD.sha256, toSha: SAME_SHAPE.sha256, edits: 2 },
      references: 1,
    };
    expect(asRestoreResult(response, layer)).toEqual({
      changed: true,
      rev: 5,
      updatedAt: response.updatedAt,
      markdown: response.markdown,
      version,
      undoVersionId: 'v1',
      images: [{ name: SAME_SHAPE.name, layer }],
    });
  });
});

describe('dialog state machine', () => {
  const run = (events: SwapEvent[], from: SwapState = initialSwapState): SwapState => events.reduce(swapReducer, from);
  const sameShape = () => planSwap({ from: OLD, to: SAME_SHAPE, layer: layerOn(OLD), reproject: fake });
  const changed = () => planSwap({ from: OLD, to: TALLER, layer: layerOn(OLD), reproject: fake });

  it('starts picking: uploading and placing the marks, nothing to replace yet', () => {
    expect(initialSwapState.phase).toBe('picking');
    expect(canReplace(initialSwapState)).toBe(false);
    expect(canCancel(initialSwapState)).toBe(true);
  });

  it('same shape: picking -> previewing, Replace available at once', () => {
    const state = run([{ type: 'loaded', plan: sameShape() }]);
    expect(state.phase).toBe('previewing');
    expect(canReplace(state)).toBe(true);
  });

  it('changed shape: picking -> confirming, Replace disabled until a placement is picked', () => {
    let state = run([{ type: 'loaded', plan: changed() }]);
    expect(state.phase).toBe('confirming');
    expect(canReplace(state)).toBe(false);
    expect(run([{ type: 'submit' }], state).phase).toBe('confirming'); // a submit while unconfirmed does nothing

    state = swapReducer(state, { type: 'placementPicked', plan: replan(state.plan!, 'fill', fake) });
    expect(state.phase).toBe('previewing');
    expect(state.plan?.placement).toBe('fill');
    expect(canReplace(state)).toBe(true);
  });

  it('changed shape: ticking "Looks right" confirms, unticking asks again', () => {
    let state = run([{ type: 'loaded', plan: changed() }, { type: 'looksRight', checked: true }]);
    expect(state.phase).toBe('previewing');
    expect(canReplace(state)).toBe(true);
    state = swapReducer(state, { type: 'looksRight', checked: false });
    expect(state.phase).toBe('confirming');
    expect(canReplace(state)).toBe(false);
  });

  it('a different placement after a pick keeps the confirmation', () => {
    const loaded = run([{ type: 'loaded', plan: changed() }]);
    const state = run(
      [
        { type: 'placementPicked', plan: replan(loaded.plan!, 'fill', fake) },
        { type: 'placementPicked', plan: replan(loaded.plan!, 'stretch', fake) },
      ],
      loaded,
    );
    expect(state.phase).toBe('previewing');
    expect(state.plan?.placement).toBe('stretch');
  });

  it('the same bytes cannot be replaced', () => {
    const plan = planSwap({ from: OLD, to: { ...OLD }, layer: layerOn(OLD), reproject: fake });
    expect(canReplace(run([{ type: 'loaded', plan }]))).toBe(false);
  });

  it('no marks and a new shape needs no confirmation', () => {
    const plan = planSwap({ from: OLD, to: TALLER, layer: null, reproject: fake });
    const state = run([{ type: 'loaded', plan }]);
    expect(isConfirmed(state)).toBe(true);
    expect(canReplace(state)).toBe(true);
  });

  it('submitting locks Cancel, and success ends in done', () => {
    const state = run([{ type: 'loaded', plan: sameShape() }, { type: 'submit' }]);
    expect(state.phase).toBe('submitting');
    expect(canCancel(state)).toBe(false);
    expect(canReplace(state)).toBe(false);
    expect(swapReducer(state, { type: 'submitted' }).phase).toBe('done');
  });

  it('a failed submit keeps the plan and the confirmation, and retry returns to where the user was', () => {
    const picked = run([
      { type: 'loaded', plan: changed() },
      { type: 'looksRight', checked: true },
      { type: 'submit' },
      { type: 'submitFailed', message: 'The document changed somewhere else.' },
    ]);
    expect(picked.phase).toBe('failed');
    expect(picked.error).toMatch(/changed somewhere else/);
    expect(picked.plan).not.toBeNull();
    expect(canCancel(picked)).toBe(true);
    const again = swapReducer(picked, { type: 'retry' });
    expect(again.phase).toBe('previewing');
    expect(again.error).toBeNull();
    expect(canReplace(again)).toBe(true);
  });

  it('a failed load can start over; the attempt counter lets the loader run again', () => {
    const failed = run([{ type: 'loadFailed', message: 'Pick a PNG, JPEG or WebP image.' }]);
    expect(failed.phase).toBe('failed');
    expect(failed.plan).toBeNull();
    expect(canReplace(failed)).toBe(false);
    const again = swapReducer(failed, { type: 'retry' });
    expect(again.phase).toBe('picking');
    expect(again.attempt).toBe(1);
  });

  it('ignores events that do not belong to the phase', () => {
    expect(swapReducer(initialSwapState, { type: 'submitted' })).toBe(initialSwapState);
    expect(swapReducer(initialSwapState, { type: 'submit' })).toBe(initialSwapState);
    const loaded = run([{ type: 'loaded', plan: sameShape() }]);
    expect(swapReducer(loaded, { type: 'loaded', plan: changed() })).toBe(loaded);
    expect(swapReducer(loaded, { type: 'submitFailed', message: 'x' })).toBe(loaded);
    expect(swapReducer(loaded, { type: 'retry' })).toBe(loaded);
  });
});

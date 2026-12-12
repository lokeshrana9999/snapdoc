/** Layers shared by the Node golden tests and the browser parity test (no Node imports). */
import type { Box, EditItem, EditLayer } from '@snapdoc/contracts';

export const BILLING = 'billing-redaction-screen.png';
export const DIAGRAM = 'payment-state-diagram.png';
export const SAMPLE_DIR = 'assignment/samples/03-checkout-visual-audit/images';

/** Window around the IBAN and Stripe fields of billing-redaction-screen.png (2560x1440). */
export const CROP: Box = { x: 540, y: 380, w: 700, h: 340 };

export const RED = '#e5484d';

export const ITEMS: Record<string, EditItem> = {
  rect: {
    id: 'r1',
    type: 'rect',
    box: { x: 548, y: 400, w: 904, h: 70 },
    style: { color: RED, width: 6.4 },
  },
  'rect-fill': {
    id: 'r2',
    type: 'rect',
    box: { x: 560.5, y: 500.25, w: 300.5, h: 90.75 },
    style: { color: '#1d4ed8', width: 3 },
    fill: 'rgba(29,78,216,0.25)',
  },
  ellipse: {
    id: 'e1',
    type: 'ellipse',
    box: { x: 580, y: 440, w: 420, h: 200 },
    style: { color: RED, width: 6.4 },
  },
  arrow: {
    id: 'a1',
    type: 'arrow',
    from: { x: 1100, y: 660 },
    to: { x: 880, y: 540 },
    style: { color: RED, width: 6.4 },
  },
  text: {
    id: 't1',
    type: 'text',
    at: { x: 600, y: 560 },
    text: 'Check this IBAN\nsecond line',
    size: 40,
    color: RED,
    plate: '#ffffff',
  },
  'text-plain': {
    id: 't2',
    type: 'text',
    at: { x: 600, y: 600.5 },
    text: 'No plate, 51.2px',
    size: 51.2,
    color: '#111111',
  },
  'blur-mosaic': {
    id: 'b1',
    type: 'blur',
    box: { x: 560, y: 405, w: 480, h: 60 },
    mode: 'mosaic',
    block: 8,
  },
  'blur-solid': {
    id: 'b2',
    type: 'blur',
    box: { x: 560, y: 405, w: 480, h: 60 },
    mode: 'solid',
    block: 8,
  },
  mask: {
    id: 'k1',
    type: 'mask',
    box: { x: 560.4, y: 405.6, w: 480.2, h: 60.3 },
  },
  step: {
    id: 's1',
    type: 'step',
    at: { x: 620.5, y: 450.5 },
    n: 3,
    size: 82,
    color: RED,
  },
  'step-wide': {
    id: 's2',
    type: 'step',
    at: { x: 760, y: 600 },
    n: 128,
    size: 64,
    color: '#f5a524',
  },
  spotlight: {
    id: 'p1',
    type: 'spotlight',
    box: { x: 700.4, y: 450.6, w: 300.2, h: 120.3 },
    dim: 0.55,
  },
};

export function layerOf(
  source: EditLayer['source'],
  items: EditItem[],
  crop: Box | null = CROP,
): EditLayer {
  return { schema: 1, source, crop, items };
}

/** One of everything, for the parity test (non-overlapping enough to read, overlapping enough to test order). */
export function allToolsItems(): EditItem[] {
  return [
    ITEMS['spotlight']!,
    ITEMS['blur-mosaic']!,
    ITEMS['rect']!,
    ITEMS['rect-fill']!,
    ITEMS['ellipse']!,
    ITEMS['arrow']!,
    ITEMS['text']!,
    ITEMS['text-plain']!,
    { ...ITEMS['blur-solid']!, id: 'b3', box: { x: 1100, y: 420, w: 200, h: 40 } },
    { ...ITEMS['mask']!, id: 'k2', box: { x: 880.4, y: 560.6, w: 220.2, h: 60.3 } },
    ITEMS['step']!,
    ITEMS['step-wide']!,
  ];
}

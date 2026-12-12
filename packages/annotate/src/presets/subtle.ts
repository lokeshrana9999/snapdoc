import { definePreset } from '../define';

/** Quiet, for dense UIs: blue, thin stroke, smaller text. */
export const subtle = definePreset({ id: 'subtle', label: 'Subtle', color: '#0091ff', strokeScale: 0.6, fontScale: 0.85, plate: false });

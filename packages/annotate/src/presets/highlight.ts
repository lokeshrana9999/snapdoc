import { definePreset } from '../define';

/** Loud, for a screenshot seen small: amber, double stroke, larger text on a plate. */
export const highlight = definePreset({ id: 'highlight', label: 'Highlight', color: '#f5a524', strokeScale: 2, fontScale: 1.25, plate: true });

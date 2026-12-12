/**
 * The few swap values the always-loaded editor needs (the file picker's `accept`, the shell's restore
 * adapter). They live apart from swap.ts and SwapDialog.tsx so those, which only a swap needs, can
 * load on demand without the document view importing them.
 */

/** What the file picker accepts and what the swap allows (GIF is stored by the server but not swapped in). */
export const SWAP_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const SWAP_ACCEPT = SWAP_MIME_TYPES.join(',');

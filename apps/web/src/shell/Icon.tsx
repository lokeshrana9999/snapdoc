/**
 * Trace icon set (from prototypes/final-r3/icons.js): 24-unit stroke paths drawn at 17 px,
 * 1.75 stroke, currentColor. Decorative by default; give a label only for icon-only controls,
 * and then put the label on the button, not here.
 */
export const ICON_PATHS = {
  outline: 'M4 6h1m4 0h11M4 12h1m4 0h8M4 18h1m4 0h10',
  clock: 'M3 5v5h5M3 10a9 9 0 1 1 1 7M12 7v5l3 2',
  export: 'M12 15V3m-5 5 5-5 5 5M4 13v6q0 2 2 2h12q2 0 2-2v-6',
  ai: 'M10 4Q9 12 2 13q7 1 8 9 1-8 8-9-7-1-8-9ZM18 2v6m-3-3h6',
  map: 'M9 3h6v5H9zM3 16h6v5H3zm12 0h6v5h-6zM12 8v4m-6 4v-4h12v4',
  check: 'm4 12 5 5L20 6',
  back: 'M20 12H4m7-7-7 7 7 7',
  plus: 'M5 12h14M12 5v14',
  play: 'M7 4v16l13-8z',
  close: 'M6 6l12 12M6 18 18 6',
  down: 'm6 9 6 6 6-6',
  edit: 'm4 16 12-12q1-1 2 0l2 2q1 1 0 2L8 20l-5 1zM14 6l4 4',
  arrow: 'M4 20 20 4M8 4h12v12',
  rect: 'M3 5h18v14H3z',
  text: 'M5 7V4h14v3M12 4v16m-4 0h8',
  blur: 'M5 5h1m5 0h1m5 0h1M5 11h1m5 0h1m5 0h1M5 17h1m5 0h1m5 0h1',
  crop: 'M6 2v16h16M2 6h16v16',
  step: 'M12 3a9 9 0 1 1-.01 0M10 10l2-2v8',
  spotlight: 'M12 6a6 6 0 1 1-.01 0M12 1v2m0 18v2M1 12h2m18 0h2',
  swap: 'M3 8h17l-5-5M21 16H4l5 5',
  undo: 'M4 5v6h6M4 11q8-9 14-2 4 5-1 10',
  shield: 'm12 2 8 3v7q0 6-8 10-8-4-8-10V5zM8 12l3 3 5-6',
  image: 'M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M15 8h1',
  source: 'm8 6-6 6 6 6m8-12 6 6-6 6',
  zoom: 'M10 3a7 7 0 1 1-.01 0M15 15l6 6M7 10h6m-3-3v6',
  // Additions in the same style for states the prototype does not draw.
  alert: 'M12 3 2 20h20L12 3ZM12 10v4m0 3v.5',
  spinner: 'M12 3a9 9 0 1 0 9 9',
  file: 'M6 3h8l5 5v13H6zM14 3v5h5',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  redo: 'M20 5v6h-6M20 11q-8-9-14-2-4 5 1 10',
} as const;

export type IconName = keyof typeof ICON_PATHS;

export function Icon({ name, size = 17, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      data-icon={name}
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

/** The snapdoc mark: two skewed leaves, as in the prototype header. */
export function Logo() {
  return (
    <span aria-hidden="true" className="t-logo">
      <span />
      <span />
    </span>
  );
}

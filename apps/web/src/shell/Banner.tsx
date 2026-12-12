import type { ReactNode } from 'react';

export interface BannerAction {
  label: string;
  onClick(): void;
  primary?: boolean;
}

const TONES = {
  info: { bg: '#eef5e3', border: '#c8d9b0', fg: '#33402d' },
  warn: { bg: '#fff8e6', border: '#f3dfa2', fg: '#6b4e00' },
  danger: { bg: '#fff1f1', border: '#f5c2c2', fg: '#8a1c1c' },
} as const;

/** A full-width notice above the document with up to two buttons. */
export function Banner({ tone, children, actions }: { tone: keyof typeof TONES; children: ReactNode; actions: BannerAction[] }) {
  const t = TONES[tone];
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-6 py-2.5 text-sm"
      style={{ background: t.bg, borderColor: t.border, color: t.fg }}
    >
      <span className="min-w-0 flex-1 leading-snug">{children}</span>
      <span className="flex gap-2">
        {actions.map((a) => (
          <button
            key={a.label}
            type="button"
            onClick={a.onClick}
            className="rounded-md border px-3 py-1 text-[13px] font-medium transition-colors"
            style={
              a.primary
                ? { background: t.fg, color: '#fff', borderColor: t.fg }
                : { background: 'rgb(255 255 255 / 70%)', color: t.fg, borderColor: t.border }
            }
          >
            {a.label}
          </button>
        ))}
      </span>
    </div>
  );
}

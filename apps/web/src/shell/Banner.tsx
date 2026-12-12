import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

export interface BannerAction {
  label: string;
  onClick(): void;
  primary?: boolean;
}

/** Action tint for information, caution tint for a decision, danger tint for a conflict. Each has an icon. */
const ICON: Record<'info' | 'warn' | 'danger', IconName> = { info: 'check', warn: 'alert', danger: 'alert' };

/** A full-width notice above the document with up to two buttons. */
export function Banner({ tone, children, actions }: { tone: keyof typeof ICON; children: ReactNode; actions: BannerAction[] }) {
  return (
    <div role="alert" className={`snap-banner snap-banner--${tone} t-rise`}>
      <Icon name={ICON[tone]} />
      <span className="snap-banner-text">{children}</span>
      <span className="snap-banner-actions">
        {actions.map((a) => (
          <button key={a.label} type="button" onClick={a.onClick} className={`t-btn ${a.primary ? 't-primary' : 't-line'}`}>
            {a.label}
          </button>
        ))}
      </span>
    </div>
  );
}

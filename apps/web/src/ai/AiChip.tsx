import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { AiStatus } from '@snapdoc/contracts';
import { useAiStatus } from './useAiStatus';

const SIGN_IN_COMMAND = 'claude auth login';
const INSTALL_COMMAND = 'npm install -g @anthropic-ai/claude-code';
const DATA_USE = 'Selected text is sent to Claude through your local Claude CLI. Snapdoc stores no keys.';
const DEMO_HOWTO = 'Paste it into the document, select the whole paragraph, then AI → Turn into steps.';

const DOT_GREEN = '#2f9e44';
const DOT_AMBER = '#f08c00';

type Tone = 'muted' | 'ready' | 'demo' | 'warn' | 'off';

interface ChipView {
  /** Visible text. Every state differs in text, never in colour alone. */
  label: string;
  /** The state spoken after "AI status:" in the accessible name. */
  name: string;
  tone: Tone;
  dot?: string;
}

/** What the chip itself shows. null: render nothing (AI explicitly disabled). */
export function chipView(status: AiStatus | null): ChipView | null {
  if (status === null) return { label: 'AI', name: 'checking', tone: 'muted' };
  if (status.provider === 'none' || status.reason === 'disabled') return null;
  switch (status.reason) {
    case 'ready':
      return { label: 'AI', name: 'ready', tone: 'ready', dot: DOT_GREEN };
    case 'demo':
      return { label: 'AI demo', name: 'demo, recorded examples', tone: 'demo' };
    case 'not_logged_in':
      return { label: 'AI · sign in', name: 'sign-in needed', tone: 'warn', dot: DOT_AMBER };
    case 'not_installed':
      return { label: 'AI off', name: 'Claude CLI not installed', tone: 'off' };
    case 'probe_failed':
      return { label: 'AI off', name: 'unavailable, could not check Claude', tone: 'off' };
  }
}

const TONE_STYLE: Record<Tone, { color: string; background: string; borderColor: string }> = {
  muted: { color: 'var(--ink-faint)', background: 'transparent', borderColor: 'transparent' },
  ready: { color: 'var(--ink)', background: 'var(--paper)', borderColor: 'var(--line-strong)' },
  demo: { color: 'var(--accent)', background: 'var(--accent-soft)', borderColor: 'var(--accent-soft)' },
  warn: { color: 'var(--ink)', background: 'var(--paper)', borderColor: 'var(--line-strong)' },
  off: { color: 'var(--ink-faint)', background: 'transparent', borderColor: 'var(--line)' },
};

function CopyButton({ text, label, testId }: { text: string; label: string; testId?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed');
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), 1800);
  }, [text]);
  return (
    <button type="button" data-testid={testId} onClick={() => void copy()} className={BUTTON_CLASS} style={BUTTON_STYLE}>
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : label}
    </button>
  );
}

const BUTTON_CLASS = 'rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-50';
const BUTTON_STYLE = { borderColor: 'var(--line-strong)', color: 'var(--ink)', background: 'var(--paper)' } as const;

function Code({ children }: { children: ReactNode }) {
  return (
    <code
      className="block overflow-x-auto rounded-md border px-2 py-1.5 text-xs"
      style={{ borderColor: 'var(--line)', background: 'var(--wash)', color: 'var(--ink)', fontFamily: 'var(--font-mono)' }}
    >
      {children}
    </code>
  );
}

function Muted({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 text-xs leading-snug" style={{ color: 'var(--ink-soft)' }}>
      {children}
    </p>
  );
}

function CheckAgain({ onClick, busy, label = 'Check again' }: { onClick: () => void; busy: boolean; label?: string }) {
  return (
    <button type="button" data-testid="ai-chip-refresh" onClick={onClick} disabled={busy} className={BUTTON_CLASS} style={BUTTON_STYLE}>
      {busy ? 'Checking…' : label}
    </button>
  );
}

export function PopoverBody({ status, refresh, refreshing }: { status: AiStatus | null; refresh: () => void; refreshing: boolean }) {
  if (status === null) return <Muted>Checking for a local Claude CLI&hellip;</Muted>;
  switch (status.reason) {
    case 'ready':
      return (
        <>
          <p className="m-0 text-xs font-semibold" style={{ color: 'var(--ink)' }}>
            {status.label ?? 'Claude CLI'}
            {status.version ? <span className="font-normal" style={{ color: 'var(--ink-faint)' }}> &middot; version {status.version}</span> : null}
          </p>
          <Muted>Signed in through your Claude CLI</Muted>
          <Muted>{DATA_USE}</Muted>
        </>
      );
    case 'demo':
      return (
        <>
          <p className="m-0 text-xs font-semibold" style={{ color: 'var(--ink)' }}>
            AI demo
          </p>
          <Muted>Recorded examples. No model is called.</Muted>
          {status.example ? (
            <>
              <blockquote
                data-testid="ai-chip-example"
                className="m-0 max-h-40 overflow-y-auto rounded-md border px-2 py-1.5 text-xs leading-snug"
                style={{ borderColor: 'var(--line)', background: 'var(--wash)', color: 'var(--ink)' }}
              >
                {status.example}
              </blockquote>
              <div>
                <CopyButton text={status.example} label="Copy example paragraph" testId="ai-chip-copy-example" />
              </div>
            </>
          ) : null}
          <Muted>{DEMO_HOWTO}</Muted>
        </>
      );
    case 'not_logged_in':
      return (
        <>
          <p className="m-0 text-xs font-semibold" style={{ color: 'var(--ink)' }}>
            Sign in to Claude to use AI.
          </p>
          <Muted>Run this in a terminal, then check again. Sign-in happens in Claude&apos;s own CLI; Snapdoc never asks for credentials.</Muted>
          <Code>{SIGN_IN_COMMAND}</Code>
          <div className="flex gap-2">
            <CopyButton text={SIGN_IN_COMMAND} label="Copy command" testId="ai-chip-copy-command" />
            <CheckAgain onClick={refresh} busy={refreshing} />
          </div>
        </>
      );
    case 'not_installed':
      return (
        <>
          <p className="m-0 text-xs font-semibold" style={{ color: 'var(--ink)' }}>
            Claude CLI not found.
          </p>
          <Muted>Install it, sign in, then check again. The editor works fine without it.</Muted>
          <Code>{INSTALL_COMMAND}</Code>
          <Code>{SIGN_IN_COMMAND}</Code>
          <div className="flex gap-2">
            <CopyButton text={INSTALL_COMMAND} label="Copy install command" testId="ai-chip-copy-command" />
            <CheckAgain onClick={refresh} busy={refreshing} />
          </div>
        </>
      );
    case 'probe_failed':
      return (
        <>
          <p className="m-0 text-xs font-semibold" style={{ color: 'var(--ink)' }}>
            Could not check Claude.
          </p>
          <div>
            <CheckAgain onClick={refresh} busy={refreshing} label="Retry" />
          </div>
        </>
      );
    case 'disabled':
      return null;
  }
}

/** Top-bar chip showing whether inline AI is usable, with a small setup popover. Hidden when AI is disabled. */
export function AiChip() {
  const { status, refresh, refreshing } = useAiStatus();
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const view = chipView(status);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (e.target instanceof Node && wrapper.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);

  // Escape is handled on the wrapper only, so it fires just when focus is inside the chip or its
  // popover. It never reaches (or steals focus from) the editor or another card's Escape handler.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || !open) return;
    e.stopPropagation();
    setOpen(false);
    button.current?.focus();
  };

  // The chip can disappear while open (status flips to disabled): drop the open state with it.
  useEffect(() => {
    if (view === null) setOpen(false);
  }, [view === null]);

  if (view === null) return null;
  const tone = TONE_STYLE[view.tone];

  return (
    <div ref={wrapper} onKeyDown={onKeyDown} className="relative shrink-0">
      <button
        ref={button}
        type="button"
        data-testid="ai-chip"
        data-state={status?.reason ?? 'checking'}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={`AI status: ${view.name}`}
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex items-center gap-1.5 border px-2.5 py-1 text-xs font-medium ${view.tone === 'demo' ? 'rounded-full' : 'rounded-md'}`}
        style={tone}
      >
        {view.dot ? <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: view.dot }} /> : null}
        {view.label}
      </button>
      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-label="AI status"
          data-testid="ai-chip-popover"
          className="absolute right-0 top-full z-40 mt-2 flex w-72 flex-col gap-2 rounded-md border p-3 shadow-lg"
          style={{ borderColor: 'var(--line-strong)', background: 'var(--paper)', animation: 'snap-rise 0.18s ease-out' }}
        >
          <PopoverBody status={status} refresh={() => void refresh()} refreshing={refreshing} />
        </div>
      ) : null}
    </div>
  );
}

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AiStatus } from '@snapdoc/contracts';
import { chipView, PopoverBody } from './AiChip';

const status = (s: Partial<AiStatus> & Pick<AiStatus, 'reason'>): AiStatus => ({
  available: s.reason === 'ready' || s.reason === 'demo',
  provider: 'claude-cli',
  ...s,
});

const html = (s: AiStatus | null) => renderToStaticMarkup(<PopoverBody status={s} refresh={() => undefined} refreshing={false} />);

describe('chipView', () => {
  it('checking is a muted AI label', () => {
    expect(chipView(null)).toMatchObject({ label: 'AI', tone: 'muted' });
  });

  it('maps every status to its label', () => {
    expect(chipView(status({ reason: 'ready' }))).toMatchObject({ label: 'AI', dot: expect.stringMatching(/^#/) });
    expect(chipView(status({ reason: 'demo', provider: 'fake' }))).toMatchObject({ label: 'AI demo', tone: 'demo' });
    expect(chipView(status({ reason: 'not_logged_in' }))).toMatchObject({ tone: 'warn' });
    expect(chipView(status({ reason: 'not_installed' }))?.label).toBe('AI off');
    expect(chipView(status({ reason: 'probe_failed' }))?.label).toBe('AI off');
  });

  it('ready and signed out differ in visible text and accessible name, not only dot colour', () => {
    const ready = chipView(status({ reason: 'ready' }))!;
    const signedOut = chipView(status({ reason: 'not_logged_in' }))!;
    expect(signedOut.label).toContain('sign in');
    expect(signedOut.label).not.toBe(ready.label);
    expect(signedOut.name).not.toBe(ready.name);
    expect(ready.name).toBe('ready');
  });

  it('every visible state has its own accessible name', () => {
    const names = (['ready', 'demo', 'not_logged_in', 'not_installed', 'probe_failed'] as const).map(
      (reason) => chipView(status({ reason }))!.name,
    );
    expect(new Set(names).size).toBe(names.length);
    expect(chipView(null)?.name).toBe('checking');
  });

  it('renders nothing when AI is disabled', () => {
    expect(chipView(status({ reason: 'disabled', provider: 'none' }))).toBeNull();
    expect(chipView(status({ reason: 'disabled' }))).toBeNull();
    expect(chipView(status({ reason: 'ready', provider: 'none' }))).toBeNull();
  });
});

describe('popover content', () => {
  it('ready shows provider, version, signed-in line and the data-use disclosure', () => {
    const out = html(status({ reason: 'ready', label: 'Claude CLI', version: '2.1.336' }));
    expect(out).toContain('Claude CLI');
    expect(out).toContain('2.1.336');
    expect(out).toContain('Signed in through your Claude CLI');
    expect(out).toContain('Claude receives the text for each action through the Claude CLI. Review writing context before generating.');
  });

  it('demo shows the example, the copy button and the how-to, never a document edit control', () => {
    const out = html(status({ reason: 'demo', provider: 'fake', example: 'Open Settings and select Security.' }));
    expect(out).toContain('Recorded examples. No model is called.');
    expect(out).toContain('Open Settings and select Security.');
    expect(out).toContain('Copy example paragraph');
    expect(out).toContain('Turn into steps');
    expect(out).toContain('Copy writing prompt');
    expect(out).toContain('Draft a sign-in check');
    expect(out).toContain('Open Settings. Select Sign in.');
  });

  it('demo without an example offers no copy button', () => {
    expect(html(status({ reason: 'demo', provider: 'fake' }))).not.toContain('Copy example paragraph');
  });

  it('signed out shows the command, Copy command and Check again', () => {
    const out = html(status({ reason: 'not_logged_in' }));
    expect(out).toContain('Sign in to Claude to use AI.');
    expect(out).toContain('<code');
    expect(out).toContain('claude auth login');
    expect(out).toContain('Copy command');
    expect(out).toContain('Check again');
  });

  it('not installed shows the install hint and Check again', () => {
    const out = html(status({ reason: 'not_installed' }));
    expect(out).toContain('npm install -g @anthropic-ai/claude-code');
    expect(out).toContain('claude auth login');
    expect(out).toContain('Check again');
  });

  it('probe failed shows the message and Retry', () => {
    const out = html(status({ reason: 'probe_failed' }));
    expect(out).toContain('Could not check Claude.');
    expect(out).toContain('Retry');
  });

  it('checking shows a placeholder', () => {
    expect(html(null)).toContain('Checking');
  });
});

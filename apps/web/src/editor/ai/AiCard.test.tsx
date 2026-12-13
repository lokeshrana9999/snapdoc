// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Composer } from './AiCard';
import { announcement } from './AiCardHost';
import type { ComposerState } from './reviewController';

const compose: ComposerState = {
  phase: 'compose', anchor: { from: 1, to: 1 }, feature: 'write', sessionId: '1', instruction: '',
  summaryPossible: false, writing: {
    mode: 'blocks', context: { title: '', heading: '', prefix: '', suffix: '', before: '', after: '' }, clipped: [],
  },
};
const review = { chooseMode() {}, submit() {}, discard() {} };
const html = (state: ComposerState) => renderToStaticMarkup(
  <Composer state={state} review={review} available drafts={{ write: '', summarize: '' }} />,
);

it('renders the writing mode before the labelled textarea and disables an empty instruction', () => {
  const view = html(compose);
  expect(view.indexOf('<select')).toBeLessThan(view.indexOf('<textarea'));
  expect(view).toContain('aria-label="Writing mode"');
  expect(view).toContain('for="ai-writing-instruction"');
  expect(view).toContain('0/800');
  expect(view).toContain('Draft a step');
  expect(view).toContain('Before you begin');
  expect(view).toMatch(/<button[^>]+disabled=""[^>]*>Generate/);
});

it('restores an instruction and keeps inline examples out of the interface', () => {
  const view = html({ ...compose, instruction: 'Name the button', writing: { ...compose.writing, mode: 'inline' } });
  expect(view).toContain('Name the button</textarea>');
  expect(view).not.toContain('Draft a step');
  expect(view).not.toMatch(/<button[^>]+disabled=""[^>]*>Generate/);
});

it('announces phases independently of token previews', () => {
  const running = {
    phase: 'running', feature: 'write', runId: '2', anchor: compose.anchor, preview: '<img>', waiting: true,
  } as const;
  expect(announcement(running)).toBe('Waiting for AI.');
  expect(announcement({ ...running, waiting: false })).toBe('Writing.');
  expect(announcement({ ...running, preview: 'new token', waiting: false })).toBe('Writing.');
});

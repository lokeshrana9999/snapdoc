// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { deriveTitle } from './docTitle';

// The cases mirror apps/server/test/docs.test.ts and the rule in apps/server/src/title.ts.
describe('deriveTitle (the server rule, on the client)', () => {
  it('is the first H1', () => {
    expect(deriveTitle('intro\n\n# Setup guide\n\n# Second', 'doc')).toBe('Setup guide');
  });

  it('skips headings inside code fences and handles CRLF and trailing spaces', () => {
    const markdown = '```\n# not a title\n```\r\n\r\n# Real  Title \r\n\r\n- a\r\n- b   \n\n\n\ttail without newline';
    expect(deriveTitle(markdown, 'doc')).toBe('Real  Title');
  });

  it('closes a fence only with a marker of the same kind and at least the same length', () => {
    expect(deriveTitle('````\n```\n# inside\n````\n# Outside', 'doc')).toBe('Outside');
    expect(deriveTitle('~~~\n```\n# inside\n~~~\n# Outside', 'doc')).toBe('Outside');
  });

  it('drops a closing hash run, ignores deeper headings and falls back to the id', () => {
    expect(deriveTitle('# Title ##', 'doc')).toBe('Title');
    expect(deriveTitle('## Only a second level\n\ntext', 'my-doc')).toBe('my-doc');
    expect(deriveTitle('', 'my-doc')).toBe('my-doc');
    expect(deriveTitle('#\n', 'my-doc')).toBe('my-doc');
  });
});

import { describe, expect, it } from 'vitest';
import { markdownToPM, pmToMarkdown, validateWriting } from '../src';

describe('safe writing output', () => {
  it.each([
    'A paragraph.', '## Heading', '### Heading', '- First\n- Second', '1. First\n2. Second',
    '## Heading\n\nA paragraph.\n\n- First\n- Second',
  ])('accepts %j with a stable codec round trip', (text) => {
    expect(validateWriting('blocks', text)).toEqual({ ok: true, text });
    const doc = markdownToPM(text);
    expect(markdownToPM(pmToMarkdown(doc))).toEqual(doc);
  });

  it.each([
    '', '<<NO_CHANGE>>', '\u200bHidden', 'before\u0000end', '\ud800', '&#x200b;Hidden', '<img src="evil.png">',
    '![picture][reference]\n\n[reference]: evil.png', '[hidden]: https://example.com', '[linked](https://example.com)',
    '<https://example.com>', 'https://example.com', 'www.example.com', '```snapdoc-flow\n{}\n```',
    '~~~\ncode\n~~~', '# Too big', '#### Too small', '3. Starts late', '1. First\n9. Last', '    code', '\n    code', '- [x] Done', '- Parent\n  - Child',
    '- First paragraph\n\n  Another paragraph', '**Bold**', 'A  \nB', '_Marked_', '> Quoted',
    Array<string>(7).fill('Paragraph').join('\n\n'), Array<string>(11).fill('- Item').join('\n'),
  ])('rejects %j', (text) => {
    expect(validateWriting('blocks', text)).toEqual({ ok: false });
  });

  it.each(['inline', 'summarize'] as const)('requires literal plain text for %s', (mode) => {
    expect(validateWriting(mode, ' Sign in. ')).toEqual({ ok: true, text: 'Sign in.' });
    for (const text of ['## Heading', 'Line\ntwo', '&amp;', '\\*', '- List', '<b>html</b>']) {
      expect(validateWriting(mode, text)).toEqual({ ok: false });
    }
  });
});

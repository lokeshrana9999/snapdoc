/// <reference types="vite/client" />
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { extensions, markdownToPM, pmToMarkdown } from '../src';
import type { PMDoc } from '../src';

const samples = import.meta.glob('../../../assignment/samples/*/document.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const fixtures = import.meta.glob('./fixtures/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

let editor: Editor | undefined;
afterEach(() => editor?.destroy());

// This package is typed without the DOM lib (the codec must stay Node-safe); the browser project has it at run time.
const dom = globalThis as unknown as { document: { createElement(tag: string): never } };

function open(md: string): Editor {
  editor = new Editor({ element: dom.document.createElement('div'), extensions, content: markdownToPM(md) });
  return editor;
}

const json = (e: Editor) => e.getJSON() as PMDoc;

describe('a real Tiptap editor with the codec extensions', () => {
  it('finds the samples and fixtures', () => {
    expect(Object.keys(samples)).toHaveLength(3);
    expect(Object.keys(fixtures).length).toBeGreaterThanOrEqual(40);
  });

  for (const [path, md] of Object.entries(samples)) {
    it(`opens ${path.split('/').slice(-2, -1)[0]} and gives the same markdown back`, () => {
      expect(pmToMarkdown(json(open(md)))).toBe(md);
    });
  }

  it('gives every fixture back unchanged after the editor has normalised the document', () => {
    for (const [path, md] of Object.entries(fixtures)) {
      expect(pmToMarkdown(json(open(md))), path).toBe(md);
    }
  });

  it('lets bold and inline code share a run (Tiptap`s own Code mark would forbid it)', () => {
    const e = open('some text\n');
    e.chain().selectAll().toggleBold().toggleCode().run();
    expect(pmToMarkdown(json(e))).toBe('**`some text`**\n');
  });

  it('writes edits as markdown: heading, list, task, link', () => {
    const e = open('hello\n');
    e.chain().selectAll().setHeading({ level: 2 }).run();
    expect(pmToMarkdown(json(e))).toBe('## hello\n');
    e.chain().selectAll().setParagraph().toggleBulletList().run();
    expect(pmToMarkdown(json(e))).toBe('- hello\n');
    e.chain().selectAll().toggleBulletList().toggleTaskList().run();
    expect(pmToMarkdown(json(e))).toBe('- [ ] hello\n');
    e.chain().selectAll().toggleTaskList().setLink({ href: 'https://x.test' }).run();
    expect(pmToMarkdown(json(e))).toBe('[hello](https://x.test)\n');
  });

  it('inserts an inline image and a table', () => {
    const e = open('text\n');
    e.chain().focus('end').insertContent({ type: 'image', attrs: { src: './images/a.png', alt: 'A' } }).run();
    expect(pmToMarkdown(json(e))).toBe('text![A](./images/a.png)\n');
    e.chain().focus('end').insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run();
    expect(pmToMarkdown(json(e))).toContain('\n\n| | |\n| --- | --- |\n| | |\n');
  });
});

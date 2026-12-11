import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { blocks, extensions, marks } from '../src';

describe('extensions', () => {
  it('import cleanly with no DOM', () => {
    // vitest runs this file in the node environment: there is no window or document
    expect('document' in globalThis).toBe(false);
    expect('window' in globalThis).toBe(false);
    expect(extensions.length).toBeGreaterThan(10);
  });

  it('build a schema headless with every node and mark the codec produces', () => {
    const schema = getSchema(extensions);
    const nodes = Object.keys(schema.nodes);
    for (const name of [
      'doc',
      'paragraph',
      'text',
      'heading',
      'blockquote',
      'bulletList',
      'orderedList',
      'listItem',
      'taskList',
      'taskItem',
      'codeBlock',
      'horizontalRule',
      'hardBreak',
      'image',
      'table',
      'tableRow',
      'tableHeader',
      'tableCell',
      'rawMarkdown',
      'rawInline',
    ]) {
      expect(nodes, name).toContain(name);
    }
    for (const mark of marks) expect(Object.keys(schema.marks), mark.name).toContain(mark.name);
  });

  it('keeps images inline, inside paragraphs', () => {
    const schema = getSchema(extensions);
    expect(schema.nodes.image?.isInline).toBe(true);
    expect(schema.nodes.paragraph?.contentMatch.matchType(schema.nodes.image!)).toBeTruthy();
  });

  it('lets code combine with other marks', () => {
    const schema = getSchema(extensions);
    const code = schema.marks.code!;
    expect(code.excludes(schema.marks.bold!)).toBe(false);
    expect(code.excludes(schema.marks.link!)).toBe(false);
  });

  it('registers each block and mark name once', () => {
    const names = blocks.map((b) => b.name);
    expect(new Set(names).size).toBe(names.length);
    const markNames = marks.map((m) => m.name);
    expect(new Set(markNames).size).toBe(markNames.length);
  });

  it('adds the source-form attributes to the schema', () => {
    const schema = getSchema(extensions);
    expect(Object.keys(schema.nodes.orderedList!.spec.attrs ?? {})).toEqual(expect.arrayContaining(['start', 'spread', 'marker']));
    expect(Object.keys(schema.nodes.taskItem!.spec.attrs ?? {})).toEqual(expect.arrayContaining(['checked', 'spread']));
    expect(Object.keys(schema.nodes.codeBlock!.spec.attrs ?? {})).toEqual(expect.arrayContaining(['language', 'meta']));
    expect(Object.keys(schema.nodes.tableCell!.spec.attrs ?? {})).toContain('align');
    expect(Object.keys(schema.marks.link!.spec.attrs ?? {})).toEqual(expect.arrayContaining(['href', 'title', 'form']));
  });
});

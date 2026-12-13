// @vitest-environment node
import { AI_SUMMARY_TOO_LONG, writingBudget } from '@snapdoc/contracts';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { atCaret, docOf, emptyParagraphBefore, rangeOf, schema } from './testing';
import {
  captureWritingSite, isWritingSiteAfterRemoval, projectSummary, projectWriting, summaryRequest, writeRequest,
} from './writingContext';

function site(state: Parameters<typeof captureWritingSite>[0]) {
  const result = captureWritingSite(state);
  if (!result) throw new Error('Expected a writing site');
  return result;
}

describe('writing context', () => {
  it('projects a blank document and accepts instruction alone', () => {
    const projection = projectWriting(site(atCaret(docOf(''), 1)));
    expect(projection).toEqual({
      mode: 'blocks', context: { title: '', heading: '', prefix: '', suffix: '', before: '', after: '' }, clipped: [],
    });
    expect(writeRequest(projection, '  Draft a step.  ')?.request.instruction).toBe('Draft a step.');
  });

  it('uses the unsaved section and keeps both sides of the caret', () => {
    const doc = docOf('# Title\n\nExcluded earlier\n\n## Section\n\n- One\n- Two\n\nChoose  now.\n\nAfter\n\n## Next\n\nExcluded later');
    const state = atCaret(doc, rangeOf(doc, 'Choose ')[1]);
    const edit = state.tr.insertText('Unsaved ', rangeOf(doc, 'After')[0]);
    const projection = projectWriting(site(state.apply(edit)));
    expect(projection.context).toEqual({
      title: 'Title', heading: 'Section', prefix: 'Choose ', suffix: ' now.', before: 'One\nTwo', after: 'Unsaved After',
    });
  });

  it('omits excluded subtrees and link destinations but keeps visible labels', () => {
    const doc = docOf([
      '# Title', 'Body [label](https://secret-destination.test) `secret-inline` visible.',
      '![secret-alt](images/secret-path.png)', '```txt\nsecret-code\n```', '```snapdoc-flow\nsecret-map\n```',
      '| secret-table |\n| --- |\n| secret-cell |', '<div>secret-raw</div>', '- Visible step',
    ].join('\n\n'));
    const capture = site(emptyParagraphBefore(doc, 1));
    const local = projectWriting(capture);
    expect(local.context.after).toContain('Body label  visible.\nVisible step');
    expect(JSON.stringify(local)).not.toContain('secret');
    const summary = projectSummary(capture);
    expect(summary).toEqual({
      context: { title: 'Title', outline: ['Title'], prose: '[1]\nBody label  visible.\nVisible step' },
    });
  });

  it('clips locally at Unicode boundaries then spends the serialized budget from farthest context inward', () => {
    const doc = docOf(`# ${'頭'.repeat(160)}\n\n## ${'見'.repeat(160)}\n\n${'😀'.repeat(901)}\n\n${'é'.repeat(600)}|${'界'.repeat(300)}\n\n${'遠'.repeat(700)}`);
    const projection = projectWriting(site(atCaret(doc, rangeOf(doc, '|')[0])));
    expect(projection.context.before).toBe('😀'.repeat(900));
    expect(projection.clipped).toEqual(['suffix', 'before', 'after']);
    const instruction = '指'.repeat(800);
    const context = { ...projection.context, before: '近'.repeat(1598) + '😀'.repeat(101), prefix: '界'.repeat(600) };
    const fit = writeRequest({ ...projection, context }, instruction)!;
    expect(fit.request.instruction).toBe(instruction);
    expect(fit.request.context.after).toBe('');
    expect(fit.request.context.before.length).toBeLessThan(1800);
    expect(fit.request.context.prefix).toBe(context.prefix);
    expect(fit.request.context.before).toMatch(/^近*(?:😀)+$/u);
    expect(writingBudget(fit.request).fits).toBe(true);
  });

  it('rejects full summaries when prose, heading counts, heading lengths, or the envelope overflow', () => {
    for (const md of ['x'.repeat(8001), '界'.repeat(4000), `# ${'x'.repeat(161)}\n\nBody`,
      `${Array<string>(33).fill('## Heading').join('\n\n')}\n\nBody`]) {
      expect(projectSummary(site(emptyParagraphBefore(docOf(md), 0)))).toEqual({ reason: AI_SUMMARY_TOO_LONG });
    }
    const summary = projectSummary(site(emptyParagraphBefore(docOf('x'.repeat(8000)), 0)));
    expect(summaryRequest(summary, '')?.context.prose).toHaveLength(8000);
    expect(summaryRequest(summary, 'x'.repeat(301))).toBeNull();
  });

  it('keeps plain positions beside formatted text, excluding inline code and link destinations', () => {
    const doc = docOf('Use `private` [label](https://private.test) now **please**.');
    const state = atCaret(doc, rangeOf(doc, 'now')[0]);
    expect(projectWriting(site(state)).context).toMatchObject({prefix: 'Use  label ', suffix: 'now please.'});
    expect(captureWritingSite(atCaret(doc, rangeOf(doc, 'please')[0] + 1))).toBeNull();
  });

  it('blocks unsupported caret shapes and leaves whitespace as an inline site', () => {
    for (const md of ['## Mark', '**Mark**', '- Mark', '> Mark', '`Mark`', '```\nMark\n```']) {
      const doc = docOf(md);
      expect(captureWritingSite(atCaret(doc, rangeOf(doc, 'Mark')[0]))).toBeNull();
    }
    const original = atCaret(docOf(''), 1);
    const tr = original.tr.insertText(' ');
    expect(site(original.apply(tr)).mode).toBe('inline');
    const image = docOf('![image](image.png)');
    const selected = atCaret(docOf('Hi'), 1);
    const state = selected.apply(selected.tr.replaceWith(0, selected.doc.content.size, image.content));
    expect(captureWritingSite(state.apply(state.tr.setSelection(NodeSelection.create(state.doc, 0))))).toBeNull();
    expect(captureWritingSite(original.apply(original.tr.addStoredMark(schema.marks.bold!.create())))).toBeNull();
  });

  it('checks slash query removal without applying a transaction', () => {
    const doc = docOf('Choose /ai now.');
    const [from, to] = rangeOf(doc, '/ai');
    const state = atCaret(doc, to);
    expect(isWritingSiteAfterRemoval(state, from, to)).toBe(true);
    expect(state.doc.textContent).toBe('Choose /ai now.');
    const mixed = docOf('**Choose** /ai');
    const [start, end] = rangeOf(mixed, '/ai');
    expect(isWritingSiteAfterRemoval(atCaret(mixed, end), start, end)).toBe(true);
    expect(captureWritingSite(state.apply(state.tr.setSelection(TextSelection.create(doc, from, to))))).toBeNull();
  });
});

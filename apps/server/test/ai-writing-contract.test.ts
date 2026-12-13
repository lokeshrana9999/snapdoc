import { describe, expect, it } from 'vitest';
import {
  AI_WRITE_CONTEXT_CAP, AI_WRITING_OUTPUT_CAP, AI_WRITING_PROMPT_RESERVE, AiRunRequestSchema,
  AiSummaryRequestSchema, AiWriteRequestSchema, AiWritingResultText, writingBudget, type AiSummaryRequest,
} from '@snapdoc/contracts';

const context = { title: '', heading: '', prefix: '', suffix: '', before: '', after: '' };
const write = { feature: 'write', mode: 'inline', instruction: 'Name the button', context } as const;
const summary: AiSummaryRequest = { feature: 'summarize', instruction: '', context: { title: '', outline: [], prose: 'Open Settings.' } };

describe('writing contracts', () => {
  it('keeps old selection and flow requests strict and accepts the two writing payloads', () => {
    for (const input of [write, summary, { feature: 'steps', selection: 'Step.' },
      { feature: 'flowGenerate', instruction: 'Make a process map' }, { feature: 'flowChange', instruction: 'Edit', graph: {} }]) {
      expect(AiRunRequestSchema.safeParse(input).success).toBe(true);
    }
    for (const input of [{ ...write, selection: 'extra' }, { ...write, context: { ...context, image: 'secret' } },
      { ...write, mode: 'other' }, { ...write, feature: 'rewrite' }, { ...summary, mode: 'inline' },
      { ...write, mode: 'blocks', context: { ...context, prefix: 'x' } },
      { ...summary, context: { ...summary.context, prose: '  ' } }, { ...write, instruction: '  ' }]) {
      expect(AiRunRequestSchema.safeParse(input).success).toBe(false);
    }
  });

  it('enforces field and instruction limits in UTF-16 and trims instructions', () => {
    for (const [field, cap] of Object.entries(AI_WRITE_CONTEXT_CAP)) {
      for (const offset of [-1, 0, 1]) {
        expect(AiWriteRequestSchema.safeParse({ ...write, context: { ...context, [field]: 's'.repeat(cap + offset) } }).success)
          .toBe(offset <= 0);
      }
    }
    expect(AiWriteRequestSchema.parse({ ...write, instruction: `  ${'😀'.repeat(400)}  ` }).instruction).toHaveLength(800);
    expect(AiWriteRequestSchema.safeParse({ ...write, instruction: '😀'.repeat(401) }).success).toBe(false);
    expect(AiWriteRequestSchema.safeParse({ ...write, instruction: '\ud800' }).success).toBe(false);
    for (const [key, cap, value] of [
      ['prose', 8000, (n: number) => 's'.repeat(n)],
      ['title', 160, (n: number) => 's'.repeat(n)],
      ['outline', 32, (n: number) => Array<string>(n).fill('Heading')],
    ] as const) {
      for (const offset of [-1, 0, 1]) {
        expect(AiSummaryRequestSchema.safeParse({ ...summary, context: { ...summary.context, [key]: value(cap + offset) } }).success)
          .toBe(offset <= 0);
      }
    }
    expect(AiSummaryRequestSchema.safeParse({ ...summary, instruction: 'x'.repeat(301) }).success).toBe(false);
  });

  it('charges canonical escaped JSON in units and bytes independently', () => {
    const withEscapes = { ...write, instruction: ' 你好\n😀 "\\"' };
    const budget = writingBudget(withEscapes);
    expect(JSON.parse(budget.envelope)).toEqual({ task: 'write', mode: 'inline', instruction: withEscapes.instruction, context });
    expect(budget.estimatedTokens).toBe(Buffer.byteLength(budget.envelope) + AI_WRITING_PROMPT_RESERVE);
    expect(budget.units).toBe(budget.envelope.length);
    const { after, ...rest } = context;
    expect(writingBudget({ ...withEscapes, context: { after, ...rest } }).envelope).toBe(budget.envelope);
    expect(writingBudget({ ...summary, context: { ...summary.context, prose: '你'.repeat(4000) } })).toMatchObject({ fits: false });
    expect(writingBudget({ ...summary, context: { ...summary.context, prose: '"'.repeat(6000) } })).toMatchObject({ fits: false });
  });

  it('checks normalized result limits for each mode', () => {
    for (const mode of ['inline', 'blocks', 'summarize'] as const) {
      const schema = AiWritingResultText[mode];
      expect(schema.parse(` \r\n${'a'.repeat(AI_WRITING_OUTPUT_CAP[mode])}\r\n `)).toHaveLength(AI_WRITING_OUTPUT_CAP[mode]);
      expect(schema.safeParse('a'.repeat(AI_WRITING_OUTPUT_CAP[mode] + 1)).success).toBe(false);
      expect(schema.safeParse('x\ny').success).toBe(mode === 'blocks');
    }
  });
});

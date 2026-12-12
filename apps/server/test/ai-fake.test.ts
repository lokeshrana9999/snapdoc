import { expect, it } from 'vitest';
import {
  DEMO_INLINE_PROMPT, DEMO_PREREQUISITES_PROMPT, DEMO_SUMMARY_PROSE, DEMO_WRITING_PROMPT,
  writingBudget, type AiWritingRequest,
} from '@snapdoc/contracts';
import { DEMO_WRITING_ANSWERS, FakeAiAdapter } from '../src/adapters/ai-fake.js';
import { promptFor } from '../src/services/ai-prompts.js';
import type { AiChunk } from '../src/ports.js';

const context = { title: 'Unrelated private title', heading: '', prefix: '', suffix: '', before: '', after: '' };
const draft: AiWritingRequest = { feature: 'write', mode: 'blocks', instruction: DEMO_WRITING_PROMPT, context };
const summary: AiWritingRequest = {
  feature: 'summarize', instruction: '', context: { title: '', outline: [], prose: DEMO_SUMMARY_PROSE },
};
const run = (fake: FakeAiAdapter, request: AiWritingRequest, signal = new AbortController().signal) =>
  fake.stream({
    ...promptFor(request), runId: 'fake', feature: request.feature, user: writingBudget(request).envelope,
    timeouts: { firstByteMs: 100, idleMs: 100, totalMs: 1000 },
  }, signal);

async function collect(stream: AsyncIterable<AiChunk>): Promise<AiChunk[]> {
  const chunks: AiChunk[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

it.each([
  [draft, DEMO_WRITING_ANSWERS.draft],
  [{ ...draft, instruction: DEMO_INLINE_PROMPT, mode: 'inline' }, DEMO_WRITING_ANSWERS.inline],
  [{ ...draft, instruction: DEMO_PREREQUISITES_PROMPT }, DEMO_WRITING_ANSWERS.prerequisites],
  [summary, DEMO_WRITING_ANSWERS.summary],
] as const)('serves the recorded writing reply %# without echoing context', async (request, answer) => {
  const fake = new FakeAiAdapter({ chunkDelayMs: 0 });
  const chunks = await collect(run(fake, request));
  expect(chunks.at(-1)).toMatchObject({ type: 'result', text: answer });
  expect(chunks.flatMap((chunk) => chunk.type === 'text' ? [chunk.delta] : []).join('')).toBe(answer);
  expect(fake.active).toBe(0);
});

it('rejects unknown requests without using another responder', async () => {
  const unexpected = () => { throw new Error('Unexpected fallback'); };
  const fake = new FakeAiAdapter({ respond: unexpected, respondFlow: unexpected });
  for (const request of [{ ...draft, instruction: 'Invent something' }, { ...summary, instruction: 'Change audience' }]) {
    await expect(collect(run(fake, request))).rejects.toMatchObject({ code: 'demo_unmatched' });
  }
});

it('cancels between writing chunks', async () => {
  const fake = new FakeAiAdapter({ chunkDelayMs: 1000 });
  const abort = new AbortController();
  const chunks = run(fake, draft, abort.signal);
  expect((await chunks.next()).value).toMatchObject({ type: 'text' });
  abort.abort();
  await expect(chunks.next()).rejects.toMatchObject({ code: 'canceled' });
  expect(fake.active).toBe(0);
});

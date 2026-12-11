/** AI_ADAPTER=none (and the default under tests): a complete opt-out. Never spawns anything. */
import type { AiStatus } from '@snapdoc/contracts';
import { AiError, type AiChunk, type AiPort } from '../ports.js';

export class NoneAiAdapter implements AiPort {
  readonly provider = 'none';

  status(): Promise<AiStatus> {
    return Promise.resolve({ available: false, reason: 'disabled', provider: 'none' });
  }

  async *stream(): AsyncGenerator<AiChunk, void, undefined> {
    throw new AiError('not_installed');
  }

  dispose(): Promise<void> {
    return Promise.resolve();
  }
}

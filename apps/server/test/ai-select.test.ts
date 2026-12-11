import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClaudeCliAdapter } from '../src/adapters/ai-claude-cli.js';
import { FakeAiAdapter } from '../src/adapters/ai-fake.js';
import { NoneAiAdapter } from '../src/adapters/ai-none.js';
import { aiConcurrencyFromEnv, aiModelFromEnv, buildApp, selectAi } from '../src/app.js';
import { FakeRenderer } from './fakes/index.js';
import { SEED_DIR } from './helpers.js';

const noWarn = (): void => undefined;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('selectAi', () => {
  it('prefers an injected port, and null disables', () => {
    const injected = new FakeAiAdapter();
    expect(selectAi({ ai: injected }, { AI_ADAPTER: 'none' }, noWarn)).toBe(injected);
    expect(selectAi({ ai: null }, { AI_ADAPTER: 'claude' }, noWarn)).toBeInstanceOf(NoneAiAdapter);
  });

  it('picks the adapter named by AI_ADAPTER outside tests', () => {
    expect(selectAi({}, { AI_ADAPTER: 'claude' }, noWarn)).toBeInstanceOf(ClaudeCliAdapter);
    expect(selectAi({}, { AI_ADAPTER: ' Claude ' }, noWarn)).toBeInstanceOf(ClaudeCliAdapter);
    expect(selectAi({}, { AI_ADAPTER: 'fake' }, noWarn)).toBeInstanceOf(FakeAiAdapter);
    expect(selectAi({}, { AI_ADAPTER: 'none' }, noWarn)).toBeInstanceOf(NoneAiAdapter);
  });

  it('defaults to the Claude CLI outside tests and to none under NODE_ENV=test or VITEST', () => {
    expect(selectAi({}, {}, noWarn)).toBeInstanceOf(ClaudeCliAdapter);
    expect(selectAi({}, { NODE_ENV: 'production' }, noWarn)).toBeInstanceOf(ClaudeCliAdapter);
    expect(selectAi({}, { NODE_ENV: 'test' }, noWarn)).toBeInstanceOf(NoneAiAdapter);
    expect(selectAi({}, { VITEST: 'true' }, noWarn)).toBeInstanceOf(NoneAiAdapter);
  });

  it('never builds the real Claude adapter from the environment under tests, and says so', () => {
    for (const env of [{ NODE_ENV: 'test' }, { VITEST: 'true' }, { VITEST: '1', NODE_ENV: 'production' }]) {
      const warnings: string[] = [];
      const port = selectAi({}, { ...env, AI_ADAPTER: 'claude' }, (m) => warnings.push(m));
      expect(port).toBeInstanceOf(NoneAiAdapter);
      expect(warnings).toHaveLength(1);
    }
    // The fake is harmless and stays available through the environment under tests.
    expect(selectAi({}, { VITEST: 'true', AI_ADAPTER: 'fake' }, noWarn)).toBeInstanceOf(FakeAiAdapter);
  });

  it('treats an unknown AI_ADAPTER as none with a warning', () => {
    const warnings: string[] = [];
    expect(selectAi({}, { AI_ADAPTER: 'gpt' }, (m) => warnings.push(m))).toBeInstanceOf(NoneAiAdapter);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('gpt');
  });

  it('buildApp under vitest serves status disabled even with AI_ADAPTER=claude in the shell', async () => {
    vi.stubEnv('AI_ADAPTER', 'claude');
    const dataDir = mkdtempSync(path.join(tmpdir(), 'snapdoc-ai-select-'));
    const app = buildApp({ dataDir, seedDir: SEED_DIR, renderer: new FakeRenderer(0) });
    try {
      await app.ready();
      const res = await app.inject({ url: '/api/ai/status', headers: { host: 'localhost:5173' } });
      expect(res.json()).toEqual({ available: false, reason: 'disabled', provider: 'none' });
    } finally {
      await app.close();
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});

describe('AI_MAX_CONCURRENT', () => {
  it('defaults to 2 and clamps to 1..4', () => {
    expect(aiConcurrencyFromEnv({})).toBe(2);
    expect(aiConcurrencyFromEnv({ AI_MAX_CONCURRENT: '' })).toBe(2);
    expect(aiConcurrencyFromEnv({ AI_MAX_CONCURRENT: 'many' })).toBe(2);
    expect(aiConcurrencyFromEnv({ AI_MAX_CONCURRENT: '0' })).toBe(2);
    expect(aiConcurrencyFromEnv({ AI_MAX_CONCURRENT: '-3' })).toBe(2);
    expect(aiConcurrencyFromEnv({ AI_MAX_CONCURRENT: '1' })).toBe(1);
    expect(aiConcurrencyFromEnv({ AI_MAX_CONCURRENT: '3' })).toBe(3);
    expect(aiConcurrencyFromEnv({ AI_MAX_CONCURRENT: '4' })).toBe(4);
    expect(aiConcurrencyFromEnv({ AI_MAX_CONCURRENT: '99' })).toBe(4);
    expect(aiConcurrencyFromEnv({ AI_MAX_CONCURRENT: '2.9' })).toBe(2);
  });
});

describe('AI_MODEL', () => {
  it('accepts plain model names, trimmed', () => {
    expect(aiModelFromEnv({ AI_MODEL: 'sonnet' })).toBe('sonnet');
    expect(aiModelFromEnv({ AI_MODEL: '  claude-sonnet-4-5  ' })).toBe('claude-sonnet-4-5');
    expect(aiModelFromEnv({ AI_MODEL: 'opus[1m]' })).toBe('opus[1m]');
  });

  it('ignores unset, empty and unsafe values (a warning for the unsafe ones)', () => {
    const warnings: string[] = [];
    const warn = (m: string): void => void warnings.push(m);
    expect(aiModelFromEnv({}, warn)).toBeUndefined();
    expect(aiModelFromEnv({ AI_MODEL: '   ' }, warn)).toBeUndefined();
    expect(warnings).toEqual([]);
    for (const bad of ['--help', 'a b', 'x;rm -rf', '$(whoami)', 'a'.repeat(65), '-x']) {
      expect(aiModelFromEnv({ AI_MODEL: bad }, warn), bad).toBeUndefined();
    }
    expect(warnings).toHaveLength(6);
  });
});

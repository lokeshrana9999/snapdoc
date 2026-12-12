/**
 * Inline AI contract (phase 4.5, plans/ai-inline-plan.md).
 *
 * GET  /api/ai/status          -> AiStatus (never blocks on a probe longer than the probe timeout)
 * POST /api/ai/status/refresh  -> AiStatus (forces a probe; at most one real probe per 5 s)
 * POST /api/ai/run             body AiRunRequest -> text/event-stream of AiEvent frames
 *
 * Every POST needs the header `X-Snapdoc-AI: 1` and a same-origin (or absent) Origin.
 * Before the stream starts, failures use the ordinary ApiError JSON body:
 *   400 invalid_body, 403 forbidden, 413 payload_too_large, 429 busy, 503 ai_unavailable.
 * After the stream starts, the only failure is a terminal `error` event.
 *
 * Frames are `data: <JSON AiEvent>\n\n`. Exactly one `meta`, zero or more `delta`, then exactly
 * one terminal `result` or `error`. EOF before a terminal event means the run was interrupted.
 * `result.text` is authoritative; deltas are a provisional preview only.
 */
import { z } from 'zod';

export const AI_HEADER = 'x-snapdoc-ai';

export const AiFeatureSchema = z.enum(['rewrite', 'shorten', 'fix_grammar', 'steps']);
export type AiFeature = z.infer<typeof AiFeatureSchema>;

/** Max selection length per feature, in UTF-16 code units (String.length). */
export const AI_INPUT_CAP: Record<AiFeature, number> = {
  rewrite: 12_000,
  shorten: 12_000,
  fix_grammar: 12_000,
  steps: 4_000,
};

/** Longest final answer the server forwards. */
export const AI_MAX_OUTPUT_CHARS = 24_000;
/** Steps: line count and per-line length. */
export const AI_STEPS_MIN = 2;
export const AI_STEPS_MAX = 10;
export const AI_STEP_MAX_CHARS = 1_000;
/** An answer the model uses to say "nothing to change" (the client shows "No changes suggested"). */
export const AI_NO_CHANGE = '<<NO_CHANGE>>';

/** A selection action (rewrite, shorten, fix grammar, steps): unchanged since phase 4.5. */
export const AiSelectionRequestSchema = z.strictObject({
  feature: AiFeatureSchema,
  selection: z.string().min(1),
});
export type AiSelectionRequest = z.infer<typeof AiSelectionRequestSchema>;

/**
 * Process maps (phase 7.5b). `flowGenerate` builds a new map from an instruction; `flowChange`
 * edits the current map. The answer (`result.text`) is a logical graph as JSON, no coordinates:
 * `{"nodes":[{"id","kind","label"}],"edges":[{"from","to","label"?}]}`. The client validates it
 * again, keeps surviving ids' cells and places new nodes (@snapdoc/flow `parseLogical`, `placeLogical`).
 */
export const AiFlowFeatureSchema = z.enum(['flowGenerate', 'flowChange']);
export type AiFlowFeature = z.infer<typeof AiFlowFeatureSchema>;
export type AiAnyFeature = AiFeature | AiFlowFeature;

export const AI_FLOW_INSTRUCTION_MAX = 500;
/**
 * Cap on the whole flow envelope the agent receives (instruction + current graph JSON), in
 * UTF-16 code units: the 8 KiB diagram plus the instruction, well under AI_MAX_OUTPUT_CHARS.
 */
export const AI_FLOW_ENVELOPE_CAP = 10_000;

const instruction = z.string().trim().min(1).max(AI_FLOW_INSTRUCTION_MAX);

export const AiFlowGenerateRequestSchema = z.strictObject({
  feature: z.literal('flowGenerate'),
  instruction,
});
/**
 * `graph` is the current saved diagram (a version-1 `snapdoc-flow` object). The schema only
 * checks it is an object; the server validates it with @snapdoc/flow `validate` (400 when not).
 */
export const AiFlowChangeRequestSchema = z.strictObject({
  feature: z.literal('flowChange'),
  instruction,
  graph: z.record(z.string(), z.unknown()),
});
export type AiFlowGenerateRequest = z.infer<typeof AiFlowGenerateRequestSchema>;
export type AiFlowChangeRequest = z.infer<typeof AiFlowChangeRequestSchema>;
export type AiFlowRequest = AiFlowGenerateRequest | AiFlowChangeRequest;

export const AiRunRequestSchema = z.union([AiSelectionRequestSchema, AiFlowGenerateRequestSchema, AiFlowChangeRequestSchema]);
export type AiRunRequest = z.infer<typeof AiRunRequestSchema>;

export const isFlowRequest = (req: AiRunRequest): req is AiFlowRequest =>
  req.feature === 'flowGenerate' || req.feature === 'flowChange';

export const AiProviderSchema = z.enum(['claude-cli', 'fake', 'none']);
export type AiProvider = z.infer<typeof AiProviderSchema>;

export const AiStatusReasonSchema = z.enum(['ready', 'demo', 'disabled', 'not_installed', 'not_logged_in', 'probe_failed']);
export type AiStatusReason = z.infer<typeof AiStatusReasonSchema>;

export const AiStatusSchema = z.object({
  /** True for `ready` and `demo`: the toolbar may offer AI actions. */
  available: z.boolean(),
  reason: AiStatusReasonSchema,
  provider: AiProviderSchema,
  /** Human label, eg "Claude CLI" or "AI demo (recorded examples)". */
  label: z.string().optional(),
  /** CLI version string, eg "2.1.336". */
  version: z.string().optional(),
  /** Demo mode only: a paragraph the recorded examples cover, for the chip's "Copy example". */
  example: z.string().optional(),
});
export type AiStatus = z.infer<typeof AiStatusSchema>;

export const AiErrorCodeSchema = z.enum([
  'not_installed',
  'not_logged_in',
  'rate_limited',
  'busy',
  'timeout',
  'canceled',
  'bad_output',
  'isolation_failed',
  'agent_failed',
  'interrupted',
  /** Fake adapter only: the selection is not one of the recorded examples. */
  'demo_unmatched',
]);
export type AiErrorCode = z.infer<typeof AiErrorCodeSchema>;

export const AiEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('meta'), runId: z.string(), provider: AiProviderSchema, model: z.string().optional() }),
  z.object({ type: z.literal('delta'), text: z.string() }),
  z.object({ type: z.literal('result'), text: z.string(), durationMs: z.number(), model: z.string().optional() }),
  z.object({ type: z.literal('error'), code: AiErrorCodeSchema }),
]);
export type AiEvent = z.infer<typeof AiEventSchema>;

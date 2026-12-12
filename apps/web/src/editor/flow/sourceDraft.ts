/**
 * Pure logic behind the Source panel: what Apply does with a draft, and the hint line. The panel
 * itself stays thin. The draft is never rewritten (the user's bytes are kept exactly), so a
 * 'ready' result carries the draft as typed.
 */
import { checkApply, parse } from '@snapdoc/flow';

/** Error lines shown before "and N more". */
export const MAX_ERROR_LINES = 5;

export const MSG_VERSION = 'This Snapdoc writes version 1 only.';

export type DraftOutcome =
  | { kind: 'unchanged' }
  | { kind: 'invalid'; errors: string[]; message: string }
  | { kind: 'ready'; source: string };

/** Up to five lines, then "and N more". */
export function capErrors(errors: readonly string[]): string[] {
  if (errors.length <= MAX_ERROR_LINES) return [...errors];
  return [...errors.slice(0, MAX_ERROR_LINES), `and ${errors.length - MAX_ERROR_LINES} more`];
}

/** Decide what Apply does. Identical text closes without a commit; otherwise it must validate. */
export function applyDraft(draft: string, original: string): DraftOutcome {
  if (draft === original) return { kind: 'unchanged' };
  const result = checkApply(draft);
  if (result.ok) return { kind: 'ready', source: draft };
  const errors = result.reason === 'version' ? [MSG_VERSION] : capErrors(result.errors);
  return { kind: 'invalid', errors, message: errors.join('\n') };
}

/** The live hint: counts when the draft parses, else the first error. */
export function summarise(draft: string): { ok: boolean; text: string } {
  const result = parse(draft);
  if (result.ok) {
    const { nodes, edges } = result.graph;
    return { ok: true, text: `${nodes.length} ${nodes.length === 1 ? 'node' : 'nodes'}, ${edges.length} ${edges.length === 1 ? 'edge' : 'edges'}` };
  }
  return { ok: false, text: result.reason === 'version' ? MSG_VERSION : (result.errors[0] ?? 'Not a valid diagram') };
}

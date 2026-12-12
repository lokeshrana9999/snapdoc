/**
 * Props contracts between the flow NodeView shell (FlowView.tsx) and its parts. Written by the
 * lead for phase 7.5b; extend, do not rename. DOM hooks every part must expose are listed in
 * plans/phase75/7.5b-agent-rules.md ("DOM contract"); the flow-editor e2e suite relies on them.
 *
 *   FlowView (shell: mode, toolbar, commit)
 *     ├─ FlowCanvas      select, drag, snap, connect, rename, add, delete, keyboard   (canvas slice)
 *     ├─ SourcePanel     textarea draft, Apply / Cancel                               (source slice)
 *     └─ FlowReview      AI run, Original / Proposed, Accept / Discard / Retry        (review slice)
 *   FlowInsert (slash /flow chooser: Start blank, From steps, Generate)               (insert slice)
 */
import type { FlowGraph } from '@snapdoc/flow';

export type CommitResult = { ok: true } | { ok: false; message: string };

/** Commit a whole new graph (canonical bytes via `serialize`) as ONE undo step. */
export type CommitGraph = (next: FlowGraph) => CommitResult;
/** Commit new source text verbatim as ONE undo step. */
export type CommitSource = (source: string) => CommitResult;

export interface FlowCanvasProps {
  graph: FlowGraph;
  /** False for read-only documents (restored version preview): no tools, no drag, no keyboard edits. */
  editable: boolean;
  /** The NodeView is focused or selected: show the tool overlay. Hidden otherwise (and always in print). */
  active: boolean;
  /** One call per committed action (drop, rename, add, connect, label, delete). Never per pointermove. */
  onCommit: CommitGraph;
  /** Short feedback for the shell's live region, eg "Cell taken by Map claims". */
  onStatus(message: string): void;
}

export interface SourcePanelProps {
  /** The saved source when the panel opened (the draft starts as this). */
  source: string;
  /** Called by Apply after `checkApply` passes; a refusal keeps the draft and shows the message. */
  onApply: CommitSource;
  /** Cancel (or Escape): discard the draft. The shell returns focus to its Source button. */
  onClose(): void;
}

export interface FlowReviewProps {
  mode: 'generate' | 'change';
  /** The graph being changed (`change`), or null (`generate`). */
  current: FlowGraph | null;
  /**
   * The saved source the run was started against, and the live one. When they differ the
   * proposal is stale: Accept is disabled and the review says so (Retry starts over from live).
   * For `generate` both are ''.
   */
  baseSource: string;
  liveSource: string;
  /** The instruction typed by the user; the review starts the run on mount. */
  instruction: string;
  /** Accept: commit once. Refusal keeps the review open with the message. */
  onAccept(next: FlowGraph): CommitResult;
  /** Discard, Cancel or close: zero document edits. The opener restores focus. */
  onClose(): void;
}

export interface FlowInsertProps {
  /** Insert a flow block with this graph where the placeholder sits (one transaction), or report why not. */
  onInsert(graph: FlowGraph): CommitResult;
  onCancel(): void;
}

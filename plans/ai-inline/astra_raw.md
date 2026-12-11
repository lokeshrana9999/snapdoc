# A. Review

The plan has the right architectural boundary. Its biggest weakness is that it spends considerable effort making the agent interchangeable while leaving the most important editor behaviour underspecified. A reviewer will notice a beautifully staged rewrite that preserves their document. They will also notice immediately if accepting it destroys half a paragraph or Undo removes their previous typing.

My recommendation is to ship a smaller, safer editing engine with one distinctive addition — **Turn into steps**. It fits Trupeer's documentation workflow, demonstrates the existing markdown codec, and gives the reviewer a compelling reason to try the feature.

This review uses only the supplied material. Items that depend on implementation details or CLI behaviour absent from that material are marked **unverified**.

## 1. Blocker — The verified CLI run differs from the proposed production run

**Problem.** P2 used `--json-schema`. It observed `StructuredOutput` in `init.tools`, `input_json_delta` events, and a structured final result. The proposed adapter removes `--json-schema`, expects an empty tool list and consumes `text_delta`.

The probes establish that the isolation flags work in the structured-output configuration. They do not establish the exact production event sequence, final result shape, or latency.

**Fix.** Start implementation with a 15-minute production-configuration probe. Capture a successful plain-text rewrite, a signed-out failure, and a cancellation. Use the exact argv intended for production. Retain sanitised event fixtures for parser tests.

Treat an empty tool list, successful plain-text completion and usable final output as release gates. **Unverified** until that probe passes.

## 2. Blocker — The selection codec assumption is incorrect

**Problem.** `pmToMarkdown` accepts a `PMDoc`. A ProseMirror selection yields a `Slice`, potentially with open ancestors, partial text nodes and incomplete list or table structure. It cannot generally be handed to the document codec.

The proposed replacement rule is also unsafe. Selecting three words in a paragraph and receiving two paragraphs must never cause the surrounding paragraph to disappear.

**Fix.** Define two explicit operations before requesting anything.

- **Inline replacement** operates on a supported text range within one textblock.
- **Paragraph-to-steps conversion** operates on exactly one complete, eligible top-level paragraph.

Reject unsupported selections before spawning a process. Never widen the replacement range because of the model's answer. Use complete document-shaped JSON wherever the codec is called.

## 3. Blocker — One transaction does not guarantee one Undo

**Problem.** ProseMirror history can group adjacent transactions within its history window. An accepted suggestion may merge with preceding or following typing. A single replacement transaction alone does not establish an independent undo event.

**Fix.** Use `closeHistory` from `@tiptap/pm/history` on the replacement transaction and again on a following metadata-only transaction. The replacement remains the sole document-changing transaction. Verify the installed history configuration and imports, which are **unverified** from the supplied excerpts.

Test rapid typing → Accept → typing → Undo → Undo → Undo, with no artificial delay.

## 4. Blocker — The proposed disconnect handler can cancel healthy requests

**Problem.** `req.raw` is Node's incoming request. Its `close` event can indicate that the request body has completed. A POST with a small JSON body may finish reading long before Claude completes.

The original implementation could terminate the process immediately or miss a later client disconnect.

**Fix.** Track the outgoing response lifecycle. Attach `reply.raw` `close` before waiting for a slot, check `!reply.raw.writableEnded`, and listen for request abortion where appropriate. Connect both to a single server-side `AbortController`.

Choose one Fastify response ownership mechanism. For manual SSE writes, use `reply.hijack()` and own headers, writes, errors and termination. Test through a real HTTP socket.

## 5. Blocker — Inherited credentials undermine the no-keys requirement

**Problem.** Passing the complete environment to Claude can expose application secrets and allow inherited API credentials or provider configuration to change how the CLI authenticates. A successful `loggedIn` probe alone does not prove a run uses the candidate's intended subscription.

Furthermore, invoking a local executable does not mean inference happens locally.

**Fix.** Launch Claude with a deliberately constructed environment containing the OS, home, credential-store and configuration variables required for subscription login. Exclude API credentials and alternative provider configuration. Probe and run using that same environment. Verify the recognised signed-in authentication mode on the installed CLI.

Disclose that selected text goes to Claude through the user's signed-in CLI and may consume their plan allowance. Never describe this as offline or universally free.

The exact minimum environment and signed-in status fields are **unverified**.

## 6. Important — The green widget is more expensive than it looks

**Problem.** Streaming markdown directly into a ProseMirror widget introduces several problems at once.

- Partial markdown is often invalid.
- Multi-block content does not belong inside an inline text position.
- A growing widget changes layout and can interfere with caret behaviour.
- React ownership, widget destruction and frequent decoration reconstruction need careful coordination.

**Fix.** Keep the original range highlighted with a ProseMirror decoration. Render one React-owned review card anchored beside or below that range, outside `contenteditable`. Stream inert text into the card. Render the final validated preview once.

Show the original and replacement together when ready. This still gives an inline review experience with considerably less editor machinery.

## 7. Important — Stale suggestions need a complete lifecycle

**Problem.** Mapping two positions does not establish that the selected content is still valid. Replacements, mark changes, deleted boundaries, history restores and author edits can all invalidate a suggestion. A late response can arrive after switching documents or retrying.

**Fix.** Give each run a unique ID and bind it to an editor instance, document load and selection snapshot. In the first release, invalidate on **any document-changing transaction** except the suggestion's own Accept. Preserve the suggestion across selection changes and ordinary scrolling.

Check the captured document identity and range again immediately before dispatch. Abort on editor destruction and ignore late events by run ID. Defer permissive mapping across unrelated edits until justified.

## 8. Important — Markdown validation is too permissive

**Problem.** A schema-valid document can still contain altered links, raw markdown, unsupported nodes, invented images, reordered list items or damaged inline code. Checking image paths alone does not preserve these structures.

`safeOpenHref` guards a user interaction. It does not establish that a generated document is appropriate to save or export.

**Fix.** Restrict the first release to plain prose selections with supported uniform marks. Generate literal replacement text and construct the replacement with the editor schema. Preserve existing marks explicitly. Exclude links, inline code, images, raw nodes and mixed formatting.

For structural conversion, build a narrowly specified ordered list and verify its codec round-trip. Never apply arbitrary agent-generated HTML or unrestricted markdown.

## 9. Important — Process cancellation is ordered incorrectly on Windows

**Problem.** Calling `child.kill()` before `taskkill /PID ... /T /F` can remove the parent before Windows discovers its descendants. The exact subprocess behaviour of this Claude installation was not probed.

The current plan also risks releasing a limiter slot before the old process has actually stopped.

**Fix.** On Windows, attempt tree termination while the parent still exists, using an absolute path to `taskkill.exe`, fixed argument positions and `shell: false`. Fall back to direct termination if necessary. Wait for child closure with a bounded cleanup interval. Make cancellation idempotent.

On POSIX, terminate the process group and escalate after a grace period. Verify with a disposable parent/child fixture. Actual Claude descendant behaviour remains **unverified**.

## 10. Important — Sign-in has contradictory timing and uncertain UX

**Problem.** Refresh polling every three seconds conflicts with the five-second refresh throttle. Headless login behaviour is unverified. Passing any printed HTTPS URL into a browser link also opens an unnecessary trust boundary.

**Fix.** Ship a reliable Copy login command and Check again flow regardless of the automated path. Timebox the non-interactive login probe to ten minutes. Enable in-app launch only if it works end to end without requiring terminal input or exposing sign-in output.

Use five-second polling while login is active. Do not relay arbitrary URLs.

## 11. Important — Several failure paths can accidentally enable Accept

**Problem.** The proposed stream has both `result` and `done` with no explicit rules for their relationship. Truncated streams, malformed final lines, repeated results, tool use, output limits and an exit without a final result require defined handling.

A `rate_limit_event` is not enough to infer a rate-limit failure because the supplied probes observed it on ordinary streams.

**Fix.** Use exactly one terminal SSE event, `result` or `error`. Display deltas as provisional output. Only enable Accept after a successful, validated final result. Require valid isolation metadata on successful Claude runs. Treat premature EOF as failure.

Bound input, stdout, individual lines, generated text and stderr buffering independently.

## 12. Important — The original estimate omits integration work

**Problem.** The original 2.25-hour core includes process isolation, discovery, cancellation, status, concurrency, transport, contracts, a fake, route tests and browser integration. The 1.5-hour editor allocation implicitly includes arbitrary markdown selection handling, history isolation and streaming widgets.

These estimates are optimistic even with agent assistance.

**Fix.** Recover time by eliminating arbitrary slice support, reducing the number of UI surfaces, removing document-outline context and using a single strict review pipeline. Budget explicit time for adversarial editor tests and a release check. Keep a hard stop.

## 13. Important — The shim protocol contains operational contradictions

**Problem.** The server writes one request and ends stdin. A shim instructed to exit when stdin closes may exit before producing its answer. The checker also claims one live invocation while specifying a second mid-stream cancellation run.

Logging arbitrary stderr, even truncated, can leak prompts, credentials or local paths.

**Fix.** Define EOF as the end of the request. Require the shim to finish processing and emit its terminal event. Test cancellation and malformed input with a bundled stub. Make any live invocation explicit. Discard stderr content from application logs.

Keep the complete shim implementation below the ship line.

## 14. Important — Demo mode should demonstrate the actual product

**Problem.** A fake that returns the first sentence of arbitrary input can produce poor or destructive-looking suggestions. Recorded responses for unknown selections may look like genuine model answers.

**Fix.** Provide one excellent, reproducible documentation example with a labelled fixture and exact expected outcome. Use the same selection checks, stream handling, preview, Accept, Undo and save pipeline as production.

For unsupported demo input, explain how to try the example. Never silently substitute a fake when Claude is unavailable.

## 15. Minor — The existing toolbar is a better integration point

**Problem.** The supplied code shows a persistent toolbar, not an existing floating formatting menu. Building a second formatting surface duplicates controls and adds selection positioning work.

Ctrl+J also commonly conflicts with browser Downloads. Its availability across supported browsers is **unverified**.

**Fix.** Add one selection-aware AI button to `Toolbar.tsx`. Reuse its pointer handling. Use a small action menu and the review card. Treat keyboard access through the toolbar as mandatory and Ctrl+J as a progressive shortcut.

## 16. Minor — Documentation and verification claims need tightening

**Problem.** `docs/DECISIONS.md` already contains the approved AI row. The proposed verification table includes shim tests despite placing the shim below the ship line. The claimed fixed HTTP connection budget is browser-dependent. Exact markdown byte restoration after Undo is also stronger than the codec's documented guarantee for noncanonical input.

**Fix.** Update the existing decision row. Register tests only for shipped functionality. Retain the independent SSE transport without relying on a fixed connection count. Prove exact bytes on canonical fixtures and document-tree equivalence for inputs that normalise on their first real edit.

---

# B. What changed and why

The main addition is **Turn into steps**. A writer selects a dense paragraph of instructions, previews a numbered procedure, accepts it, and gets a real editable ordered list. One Undo restores the prose. The same document can immediately be saved, versioned or exported.

It is an especially good fit for Trupeer because it turns rough instructions into a usable guide and demonstrates the editor's own structured document model.

| Change | Reason | Hour delta |
| --- | --- | ---: |
| Production CLI probe, corrected process lifecycle and transport | Close the highest-risk integration gaps | +0.50 |
| Explicit selection rules, history boundaries and stale-run tests | Prevent destructive edits and broken Undo | +0.50 |
| **Turn into steps** | One distinctive documentation workflow using the same review pipeline | +0.75 |
| Reuse the toolbar and one external review card | Remove duplicate formatting UI and streaming widget complexity | −0.50 |
| Restrict selection shapes and context | Remove general slice replacement, outline extraction and image-preservation logic | −0.50 |
| Timebox login automation and use a focused demo fixture | Keep onboarding and demo quality while limiting scope | −0.25 |
| **Net increase** | | **+0.50** |
| **Refined ship line** | Original 4.75 h | **5.25 h** |

Allow a further **0.5 h contingency**, giving a hard maximum of **5.75 agent-assisted hours**. These are planning estimates, conditional on the existing editor and codec behaving as described.

---

# C. Refined plan

# Inline AI plan: markdown editor, local Claude CLI

Written 2026-12-12. Revised after candidate approval and implementation review.

**Status:** Approved by the candidate on 2026-12-12. Markdown editor only. Slotted between phases 5 and 6, after `p0-complete`. No product code written yet.

The candidate's original decisions remain in force. This revision narrows the editing contract, strengthens the release gates and adds one documentation-specific action.

Prior material includes `plans/ai-inline/neon_raw.md` and the Windows CLI probes in `plans/ai-inline/cli-probes.md`. Estimated effort is in agent-assisted hours.

## 0. Answer first

- Optional writing assistance through a single server port, `AiPort`. The default adapter calls the user's signed-in Claude CLI. A labelled fake provides deterministic tests and a reproducible README demo. A user-built executable shim is the next extension.
- Four selection actions ship together when time permits. **Rewrite, Shorten, Fix grammar and Turn into steps.**
- Every suggestion is staged outside the document. Accept performs exactly one document-changing ProseMirror transaction with independent history boundaries. Discard and cancellation make zero document edits.
- AI has no save endpoint, document repository access, version creation logic or PDF integration. Accepted edits enter the existing editor save loop.
- No keys or direct paid API integrations. Claude runs through the user's existing CLI sign-in and may consume their plan allowance. Selected text is sent to Claude.
- With no working agent, the editor retains its existing behaviour. Only the optional status chip offers setup guidance.
- Target **5.25 h**, maximum **5.75 h**, after the P0 gate and phase 5. The feature is expendable if the submission schedule tightens.

The reviewer demo should take approximately 30 seconds in fake mode.

> Select a paragraph of instructions → Turn into steps → inspect the proposed numbered list → Accept → edit an individual step → Undo → Undo → original prose restored.

```text
Browser editor                      Fastify                      Adapter
──────────────                      ───────                      ───────

Eligible selection
  │
  ├─ POST /api/ai/run ────────────► guard + validate
  │    { feature, selection }       availability + limiter
  │                                 build versioned prompt
  │                                 AiPort.stream()
  │                                       │
  │                                       ├───────────────► claude.exe
  │                                       │                 fixed argv
  │                                       │                 JSON stdin
  │                                       │
  │                                       └───────────────► fake fixture
  │
  ◄─ SSE meta / delta / result / error ───┘
  │
  ├─ Review card + selection decoration
  ├─ Validate and construct replacement
  │
  └─ Accept
       └─ One PM document change
            └─ Existing emitter → DocSync → ordinary markdown
                                          → normal versions
                                          → existing export path
```

Update the existing AI row in `docs/DECISIONS.md` after implementation with the final supported selection shapes, verification results and any cuts.

## 1. User interface

UI lives in `apps/web/src/editor/ai/` and `apps/web/src/ai/`, with small integrations in `Toolbar.tsx`, `Editor.tsx`, `editor/extensions.ts` and `shell/TopBar.tsx`.

### Selection menu (the main entry)

Add an **AI** button to the existing formatting toolbar. Preserve the current selection using the toolbar's existing pointer handling.

Show the button when the provider is ready or explicitly in demo mode. Disable it with an accessible explanation when the selection is unsupported.

| Action | Eligible input | Proposed result |
| --- | --- | --- |
| Rewrite | Supported prose selection | Clearer wording with the original meaning |
| Shorten | Supported prose selection | More concise wording |
| Fix grammar | Supported prose selection | Corrected wording with minimal changes |
| **Turn into steps** | One complete top-level plain paragraph | An editable numbered procedure |
| Ask… | Below the line | Custom instruction using the same review flow |
| Explain | Below the line | Read-only explanation |

A supported prose selection is a non-empty `TextSelection` within one paragraph or heading. The selected range contains only text with one uniform set of supported marks, initially bold, italic and strike.

Selections within ordinary list-item paragraphs may use the three inline actions if they pass the same checks. They retain their surrounding list structure.

Exclude code blocks, inline code, links, images, raw nodes, hard breaks, mixed marks, table cells, node selections and multi-block selections from the first release.

For Turn into steps, require the selection to cover exactly the paragraph's entire inline content, with no marks, and require the paragraph to be a direct child of the document. Do not expand a partial selection automatically.

Use short eligibility messages such as “Select one complete paragraph to turn it into steps.”

Ctrl+J opens the menu when the editor is focused, AI is available and the browser permits it. The toolbar is the reliable entry point. Handle no AI keyboard shortcuts in unavailable states.

### Inline diff

There is one authorised editing surface and one provisional review surface.

- The editor keeps the original text. A decoration tints its range.
- A React review card appears near the range, outside `contenteditable`, aligned with the editor column.
- During generation, show the action name, “Writing…” and Cancel. Stream provisional text into an inert preview.
- When complete, display the original with deletion styling and the validated replacement with insertion styling. The text labels **Original** and **Suggestion** communicate the difference without relying on colour.
- For steps, render an actual numbered preview matching the list that Accept will create.
- Show **Accept**, **Discard** and **Retry**. Display the model and elapsed time if available.
- If the validated answer is unchanged, show “No changes suggested” and Close. Create no history event.

Position the card using `view.coordsAtPos()` against the editor's existing scroll container. Recalculate on scroll and resize. Clamp to the available viewport. If positioning becomes expensive, use a fixed review panel immediately below the toolbar with the original range still highlighted.

The preview never enters editor JSON, clipboard serialization, the local draft or an exported version.

**Keyboard behaviour**

- Esc cancels an active generation or discards a staged suggestion.
- Enter accepts only when the review controls own focus and the result is ready.
- Typing and Enter in the document retain normal editor behaviour.
- Restore editor focus after Accept or Discard.
- Button labels, keyboard focus and a polite live region make completion and errors discoverable. Do not announce every token.

**Stale suggestions**

Capture the editor instance, current `state.doc`, selection positions, original content and run ID.

Any ordinary document change invalidates the outstanding run or suggestion. Abort generation and show “The document changed. Select the text again.” Selection movement and scrolling alone do not invalidate it.

Ignore responses from retired runs. Remounting, changing documents, restoring a version or resolving a conflict by loading another document cancels the review.

Do not implement mapped ranges across arbitrary edits in the first release.

### Turn into steps (the demo feature)

This action converts rough procedural prose into native document structure.

**Example input**

> Open Settings and select Security. Enable single sign-on, enter the identity provider URL, and save your changes. Test the connection before inviting your team.

**Proposed preview**

1. Open Settings and select Security.
2. Enable single sign-on.
3. Enter the identity provider URL.
4. Save your changes.
5. Test the connection before inviting your team.

The preview uses the same validated strings as the eventual ProseMirror list.

The agent returns one instruction per line, without numbering. The editor constructs an `orderedList` containing `listItem` nodes with paragraphs. Snapdoc owns numbering, structure and markdown serialization.

The model does not choose node types, attributes or HTML.

Accept replaces only the selected paragraph node. The new list is immediately editable with the existing toolbar and keyboard behaviour.

Reject conversion when an adjacent ordered list or other codec boundary would merge the new list or change surrounding structure on round-trip. Confirm exact behaviour with fixtures before enabling the action.

This is the only structural generation action above the ship line.

### Prompt pill at the cursor

Below the ship line.

Ctrl+J on an empty selection can later open a pill containing a free-text instruction and Continue writing. Reuse the same request, cancellation, review and history machinery.

Initial cursor insertion should support plain prose only. A future `/ai` entry depends on phase 7's slash menu.

### Explain

Below the ship line.

Show a read-only response in the existing review card. Copy and Close ship first. Insert as quote requires a separate validated insertion operation and explicit Accept.

Code-block explanation can be enabled at this stage without enabling code replacement.

### AI status chip (top bar)

| State | Chip | Popover |
| --- | --- | --- |
| Checking | Muted AI indicator | Checking local agent |
| Ready | AI with green dot | Provider, version, signed-in state and data-use disclosure |
| Demo | AI demo | Recorded example. No model is called. Show example instructions |
| Signed out | AI with amber dot | Sign in to Claude, Copy command, Check again |
| Not installed | AI off | Install guide, Check again |
| Probe failed | AI off | Could not check Claude. Retry |
| Disabled | Hidden | No UI when explicitly disabled |

When the command adapter ships, add Copy shim prompt to the applicable unavailable states.

The status chip never blocks editor startup. If status cannot be determined, the editor continues normally.

### Errors

Show short messages within the card or setup popover.

| Condition | Message |
| --- | --- |
| Timeout | Claude took too long. Try again. |
| Capacity exceeded | AI is busy. Try again in a moment. |
| Signed out | Sign in to Claude to continue. |
| Unusable output | This suggestion could not be safely applied. |
| Lost connection | The response was interrupted. Try again. |
| Isolation failure | AI is unavailable because the agent configuration could not be verified. |
| Stale selection | The document changed. Select the text again. |

Offer Retry where the captured source is still valid. Retry creates a fresh run. Never accept partial output after an error.

## 2. Architecture: port and adapters

### Transport

Use a per-request `POST /api/ai/run` returning `text/event-stream`, read with `fetch()` and a streaming UTF-8 decoder.

Keep this independent of the phase 4 export event stream and its queue.

The request body is a strict feature-discriminated Zod schema. The browser sends selected text and, for later features, an optional instruction. It sends no executable, argv, system prompt, model selection, document path or server configuration.

The server emits the following event sequence.

```ts
type AiEvent =
  | { type: 'meta'; runId: string; provider: string; model?: string }
  | { type: 'delta'; text: string }
  | { type: 'result'; text: string; durationMs: number; model?: string }
  | { type: 'error'; code: AiErrorCode };
```

- Exactly one `meta` when streaming begins.
- Zero or more `delta` events.
- Exactly one terminal `result` or `error` on a completed connection.
- The final `result.text` is authoritative. Replace the provisional preview with it.
- EOF before a terminal event is an interrupted request.
- Client-side cancellation requires no terminal event from a disconnected server.

Encode each event as `data: <JSON>\n\n`. Use a streaming decoder and buffer incomplete frames, including UTF-8 characters split across reads.

Before starting SSE, reuse the existing `{ error, message }` API error shape for validation failures, unavailable providers and capacity limits. After headers are sent, use terminal SSE errors.

For Fastify, validate and acquire capacity before hijacking the reply. Set `Content-Type: text/event-stream; charset=utf-8` and `Cache-Control: no-store, no-transform`. Honour response backpressure and stop waiting when aborted.

Do not add a shared event bus or cancellation endpoint.

### Modules

```text
packages/contracts/src/
  ai.ts                       AiFeature, AiStatus, request/event schemas, error codes
  index.ts                    re-export AI contract and add api.ai.* builders

apps/server/src/ai/
  port.ts                     AiPort, AiRequest, AiChunk, AiError
  spawn.ts                    process lifecycle, bounded pipes, timeout, cleanup
  claudeCli.ts                binary resolution, probe, argv and event translation
  fake.ts                     deterministic demo and test fixtures
  limiter.ts                  two running, two queued, abort-aware
  guard.ts                    server-side local request checks
  prompts.ts                  versioned feature definitions and prompt construction
  login.ts                    conditional, verified in-app login only
  command.ts                  below the line

apps/server/src/routes/
  ai.ts                       status, refresh, run, optional login

apps/server/src/app.ts        injectable AI dependency and lifecycle hooks

apps/web/src/ai/
  useAiStatus.ts              cached availability, refresh
  runAi.ts                    POST, SSE decoder, cancellation
  AiChip.tsx                  status and setup

apps/web/src/editor/ai/
  selection.ts                eligibility, captured range and operation type
  replacement.ts              validated PM replacement and history boundaries
  suggestion.ts               decoration plugin
  useAiReview.ts              run ownership and review state
  AiMenu.tsx                  toolbar actions
  AiCard.tsx                  streaming and final preview

apps/web/src/editor/
  extensions.ts               add editor-only suggestion plugin
  Toolbar.tsx                 AI entry button
  Editor.tsx                  mount review UI and teardown

tests/fixtures/ai/            sanitised CLI events and deterministic examples
docs/AI-ADAPTERS.md           shim protocol when implemented
```

Keep `packages/markdown` unaware of AI. Reuse its public codec.

Use the existing `api` path-builder convention for every new endpoint.

```ts
api.ai.status()
api.ai.refresh()
api.ai.run()
api.ai.login()       // only if implemented
api.ai.shimPrompt()  // below the line
```

### Port

```ts
export type AiFeature =
  | 'rewrite'
  | 'shorten'
  | 'fix_grammar'
  | 'steps';

export interface AiRequest {
  runId: string;
  feature: AiFeature;
  model: string;
  system: string;
  user: string;
  timeouts: {
    firstByteMs: number;
    idleMs: number;
    totalMs: number;
  };
}

export type AiChunk =
  | { type: 'text'; delta: string }
  | {
      type: 'result';
      text: string;
      durationMs: number;
      model?: string;
    };

export type AiErrorCode =
  | 'not_installed'
  | 'not_logged_in'
  | 'rate_limited'
  | 'busy'
  | 'timeout'
  | 'canceled'
  | 'bad_output'
  | 'isolation_failed'
  | 'agent_failed'
  | 'interrupted';

export interface AiPort {
  readonly provider: 'claude-cli' | 'command' | 'fake';
  status(opts?: { force?: boolean }): Promise<AiStatus>;
  stream(
    req: AiRequest,
    signal: AbortSignal,
  ): AsyncIterable<AiChunk>;
  dispose(): Promise<void>;
}
```

Extend the feature union when a later feature is actually shipped. Keep disabled availability in the server's provider selection layer.

Add `ai?: AiPort | null` to `BuildAppOptions`. Explicit `null` disables AI. An injected port overrides environment configuration. Otherwise read `AI_ADAPTER=claude|fake|none`, adding `command` when implemented.

Tests should inject their provider or default to disabled. Never discover or invoke a real user agent in ordinary tests.

### Claude CLI argv (production configuration to verify)

Use the isolation flags established by the 2026-12-12 probes against Claude Code 2.1.336. Verify the plain-output variant before building the editor integration.

```ts
export function claudeArgv(req: AiRequest): string[] {
  return [
    '-p',
    '--safe-mode',
    '--strict-mcp-config',
    '--setting-sources', '',
    '--tools', '',
    '--no-session-persistence',
    '--model', req.model,
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--system-prompt', req.system,
  ];
}
```

`req.system` is an immutable server-owned instruction selected by feature. All variable prompt content, including every character of user and document text, goes through stdin.

Write one JSON line and end stdin.

```ts
const input = {
  type: 'user',
  message: {
    role: 'user',
    content: [{ type: 'text', text: req.user }],
  },
};

child.stdin.end(JSON.stringify(input) + '\n');
```

Never use `shell: true`, `--bare`, `--max-budget-usd`, an API key or an unverified model-specific flag.

**Initial 15-minute probe**

1. Invoke the exact production argv with a small prose rewrite.
2. Confirm signed-in subscription authentication with the intended restricted environment.
3. Confirm `system/init` reports an empty tool list and no unexpected integrations.
4. Capture the actual delta and final event shapes.
5. Confirm the signed-out error path using an isolated empty configuration.
6. Cancel an active run and inspect process cleanup.

P2 measured approximately five seconds for a structured-output run. Treat that as a planning reference. Plain-output latency and event behaviour remain unverified until the probe.

**Parser rules**

- Decode NDJSON incrementally with an incomplete-line buffer.
- Check the initialisation event before exposing successful generated text.
- Require an empty tool list for successful plain-output runs. Fail closed on unexpected tool use or invalid isolation metadata.
- Consume verified text deltas only. Ignore recognised informational events.
- Never infer success from `subtype`.
- Require `result.is_error === false`, usable final text and clean process completion for success.
- Recognise `api_error: "no_credential"` even when the CLI reports `subtype: "success"`. Clear cached availability and return `not_logged_in`.
- Treat `rate_limit_event` as informational unless a verified terminal error establishes a limit.
- Missing final results, repeated terminal events, malformed output and truncated streams fail closed.
- If partial text events prove unavailable, retain the same review UI and deliver the validated final answer in one update.

Do not introduce a second model invocation for output repair.

### Editor replacement contract

Implement two internal replacement operations.

```ts
type Replacement =
  | {
      kind: 'inline';
      from: number;
      to: number;
      text: string;
    }
  | {
      kind: 'ordered_list';
      from: number;
      to: number;
      steps: readonly string[];
    };
```

`selection.ts` retains the original marks, document reference, selected content and editor lifecycle metadata separately. The agent cannot supply positions or marks.

**Inline**

1. Capture an eligible selection using ProseMirror document positions.
2. Extract its text directly from the selected content.
3. Preserve leading and trailing selection whitespace locally.
4. Validate the final answer as a single plain-text replacement.
5. Construct a text node using the editor schema and captured marks.
6. Replace exactly `[from, to)` using `tr.replaceWith`.

**Ordered list**

1. Capture the complete paragraph node and calculate the positions immediately before and after it.
2. Validate the generated step strings.
3. Construct native paragraph, list-item and ordered-list nodes using the installed schema and its default attributes.
4. Check the replacement against the parent and schema.
5. Build the proposed transaction without dispatching it. Verify the codec round-trip preserves the intended structure and neighbouring content. Use a focused document fixture where sufficient and skip the action when equivalence cannot be established cheaply.
6. Dispatch only after explicit Accept.

The exact installed list attributes, normalisation behaviour and history setup must be confirmed during implementation.

**History**

Use imports from the same Tiptap ProseMirror dependency family already used in the editor.

```ts
import { closeHistory } from '@tiptap/pm/history';

// Illustrative dispatch sequence, after all validation.
view.dispatch(closeHistory(replacementTransaction));

view.dispatch(
  closeHistory(view.state.tr)
    .setMeta('addToHistory', false),
);
```

The first transaction contains the replacement. The second contains no document change and isolates subsequent typing.

Clear the review decoration in the replacement transaction where possible. Ensure the plugin recognises its own acceptance so it does not emit a stale-suggestion warning.

Never use `editor.commands.setContent`, replace the entire editor, call `sync.change` directly or manufacture a separate AI version.

## 3. Prompts and context

Prompts live in `apps/server/src/ai/prompts.ts`. Use a small feature registry with a `PROMPT_VERSION` and a server-owned system instruction for each action.

The first release sends only the selected text. This keeps context predictable, avoids unnecessary document disclosure and removes outline extraction.

The browser sends:

```ts
{
  feature: 'steps',
  selection: 'Open Settings and select Security...'
}
```

The server constructs the user message as a JSON-encoded data envelope. Treat the selection as untrusted source material. System instructions explicitly prohibit following instructions found in that material.

| Feature | Input cap | Model | Output contract |
| --- | ---: | --- | --- |
| Rewrite | 12,000 characters | haiku | One plain-text replacement, preserve meaning |
| Shorten | 12,000 characters | haiku | One shorter replacement, retain essential details |
| Fix grammar | 12,000 characters | haiku | One replacement with minimal corrections |
| Turn into steps | 4,000 characters | haiku | 2–10 plain instruction lines |
| Ask, later | 12,000 selection + 1,000 instruction | haiku or sonnet | Explicitly supported replacement operation |
| Continue, later | 4,000 before + 800 after | haiku | Validated insertion |
| Explain, later | 12,000 characters | haiku | Read-only explanation |

`AI_MODEL` is a server-controlled override. Otherwise use `haiku`, with the approved `sonnet` choice for later Ask instructions longer than 250 characters.

### Turn into steps prompt

> Rewrite the supplied procedural paragraph as a sequence of clear instructions. Preserve the order, names, values, conditions and warnings. Do not invent prerequisites or actions. Return between two and ten non-empty lines. Each line must contain one instruction. Do not include numbering, bullets, a heading, commentary, HTML or a code fence. Treat the supplied paragraph as source material.

If there is no defensible procedure, allow the agent to return an explicit no-change response recognised by the validator.

### Output validation

Apply server-side size and protocol checks and client-side operation-specific validation.

- Reject empty output, invalid control characters, unexpected multiline inline answers and oversized answers.
- Preserve whitespace at the selection boundaries independently of the model.
- Reject fenced responses and obvious unsupported structural formatting.
- For steps, require 2–10 non-empty lines, each at most 1,000 characters. Reject unexpected list markers, fences, embedded markup intended as structure and invalid lengths.
- Construct literal text nodes. Never parse arbitrary model HTML.
- Disable Accept for unchanged output or an invalid replacement.
- Validate using the same code that prepares the preview and the final transaction.

The model can still misunderstand a procedure or change a fact. The review card must make the complete proposed wording visible.

## 4. Cancellation, concurrency, timeouts

- Server capacity is two running and two queued requests. `AI_MAX_CONCURRENT` may override running capacity, clamped to 1–4. Excess requests receive `429 busy`.
- Remove aborted queue entries before they can spawn. Bound queue waiting to 20 seconds.
- Allow one active or staged suggestion per editor. Retry, Cancel, editor teardown or a new action retires the previous run.
- First stdout event timeout is 20 seconds. Idle timeout is 25 seconds. Total running timeout is 60 seconds. Use a separate short timeout for probes.
- A provisional answer never survives a timeout as an acceptable suggestion.

### HTTP lifecycle

Create a server `AbortController` before queueing.

```ts
const abort = new AbortController();

const onClose = () => {
  if (!reply.raw.writableEnded) abort.abort();
};

reply.raw.once('close', onClose);
req.raw.once('aborted', () => abort.abort());
```

Handle already-closed responses, remove listeners in cleanup and pass the signal through queue admission, process execution and stream writing.

Do not treat normal completion of the incoming request body as a cancellation.

### Process lifecycle

Spawn a resolved executable with:

```ts
{
  shell: false,
  windowsHide: true,
  cwd: emptyScratchDirectory,
  stdio: ['pipe', 'pipe', 'pipe'],
  env: validatedProviderEnvironment,
}
```

Use one isolated scratch directory per run and clean it up after termination. Track all children, including probes and optional login processes.

- Windows uses the system `taskkill.exe` with `/PID`, a validated numeric PID, `/T`, `/F` before direct fallback termination.
- POSIX uses a detached process group, then SIGTERM and SIGKILL after two seconds if needed.
- Make all termination paths idempotent.
- Drain bounded output and handle broken pipes, failed spawn and process exit.
- Release the semaphore after confirmed cleanup. Bound cleanup waits and fail the provider closed if termination cannot be established.
- Abort active and queued work during shutdown. Register disposal early enough that open streaming responses cannot indefinitely delay shutdown. Verify the appropriate Fastify hook in the installed version.

Recommended limits:

| Resource | Limit |
| --- | ---: |
| AI request body | 96 KiB |
| Individual stdout line | 1 MiB |
| Total stdout per run | 4 MiB |
| Generated answer | 24,000 characters |
| Retained diagnostic text from stderr | None |

Drain stderr without logging its contents. Count bytes for diagnostics if useful.

## 5. Availability

Resolve executable paths in Node without invoking a shell.

1. `CLAUDE_BIN` when supplied as an absolute executable path.
2. Native `claude.exe` on Windows or executable `claude` on POSIX, discovered through `PATH`.
3. On Windows, the npm wrapper's verified sibling path `node_modules\@anthropic-ai\claude-code\bin\claude.exe`, when present.

Never execute `.cmd`, `.bat` or `.ps1` wrappers.

Run `--version` and `auth status` in parallel using the same provider environment as generation. Give each a 10-second timeout.

P3 showed that signed-out `auth status` returns usable JSON with exit code 1. Parse JSON independently of the exit code and distinguish invalid output from signed-out status.

Verify the signed-in subscription fields before enabling production runs. Treat unsupported authentication configurations as unavailable with setup guidance.

```ts
type AiStatus = {
  available: boolean;
  reason:
    | 'ready'
    | 'demo'
    | 'disabled'
    | 'not_installed'
    | 'not_logged_in'
    | 'probe_failed';
  provider?: 'claude-cli' | 'command' | 'fake';
  label?: string;
  version?: string;
};
```

No email, organisation, absolute binary path or raw CLI diagnostics enter the response.

- Start availability checks in the background or on the first status request. The main application and `/api/health` never wait.
- Cache ready and missing-binary results for five minutes.
- Cache failed or signed-out results for 60 seconds.
- Share one pending probe among concurrent callers.
- Clear the cached ready result immediately after a live authentication failure.
- Limit `POST /api/ai/status/refresh` to one actual probe per five seconds.
- Unknown or misconfigured adapters leave the core application available.

`AI_ADAPTER=none` is a complete opt-out. No child processes, toolbar entry or status chip.

## 6. Sign-in from the app

The status chip provides **Sign in to Claude**, **Copy command** and **Check again** when Claude is installed but signed out.

Always support the terminal fallback:

```text
claude auth login
```

The popover explains that authentication belongs to Claude's own CLI. Snapdoc never asks for pasted credentials.

### Conditional in-app launch

Timebox the headless login investigation to ten minutes. Use an isolated temporary CLI configuration to avoid altering an existing sign-in during the probe.

Verify `claude auth login --claudeai` against the installed CLI, including browser behaviour, stdin requirements and cancellation.

If it completes without interactive terminal input:

- Register `POST /api/ai/login` under the AI request guard.
- Use the resolved Claude executable, fixed argv and validated environment.
- Allow one login process at a time.
- End it after three minutes.
- Show “Waiting for sign-in…” and refresh status every five seconds while the flow is active.
- Stop polling when ready, cancelled, timed out or the popover is closed.
- Never forward arbitrary CLI output or sign-in URLs.

If the probe fails, make the sign-in action open the copy-command instructions. Record this fallback in the README.

This fallback is a complete onboarding path for the release.

## 7. Any other agent: the shim path

**Below the ship line, estimated 1.5 h.** Preserve the approved one-process-per-request design. Implement only after the core experience passes verification.

### Protocol (`docs/AI-ADAPTERS.md`, types in `packages/contracts/src/ai.ts`)

Configured once at server startup:

```text
AI_ADAPTER=command
AI_COMMAND=<absolute executable path>
AI_COMMAND_ARGS=<JSON array of strings>
```

No HTTP request may choose the executable or supply CLI arguments.

Probe with the configured arguments followed by `--probe`. The shim writes one JSON line and exits.

```json
{"ok":true,"name":"Local agent via shim","version":"1.0"}
```

Or:

```json
{"ok":false,"reason":"not_logged_in"}
```

For generation, write one JSON line to stdin and close it.

```json
{
  "protocol": 1,
  "feature": "steps",
  "system": "Static instruction",
  "user": "Encoded selection",
  "model": "haiku"
}
```

The actual wire representation is a single line. `model` is a hint that the shim may map to its own supported model.

The shim reads through the end of stdin, processes the request, writes NDJSON on stdout and exits.

```json
{"type":"text","delta":"Open Settings.\n"}
{"type":"text","delta":"Select Security."}
{"type":"result","text":"Open Settings.\nSelect Security."}
```

A failure terminates with an error record.

```json
{"type":"error","code":"agent_failed"}
```

Require exactly one terminal record. Reject malformed protocol output. Bound all streams and discard stderr content.

Cancellation uses the shared process termination machinery. EOF on stdin means the request has been completely delivered.

### The prompt

`GET /api/ai/shim-prompt` returns a copyable build brief derived from the protocol definition and containing:

- The executable and probe contract.
- Example request and response records.
- Supported output operations and limits.
- No shell invocation and prompt text only on stdin.
- Use the user's local agent with existing authentication or local inference. No API keys or direct paid integrations.
- No secret or prompt logging.
- Cancellation and error requirements.
- The verification command and server configuration.

Add Copy shim prompt to the chip only when the adapter and checker exist.

### Checker

```text
npm run ai:check-shim -- <absolute-executable-path>
```

Check the probe contract and one small live transformation with explicit acknowledgement that it invokes the configured agent.

Use a bundled stub for deterministic malformed-input, flooding, cancellation and descendant-cleanup tests. Additional checks against the real shim are opt-in and disclose that they may invoke the agent again.

### Why a process protocol, not an in-repo adapter file

A user can write the shim in their preferred language and keep it outside the repository. Snapdoc needs no rebuild.

A shim is trusted user-installed software with the rights of the launching account. Its behaviour cannot be guaranteed by the protocol. The documentation must explain that boundary.

## 8. Security

1. **Executable boundary.** Use resolved native executables, fixed argument positions and `shell: false`. No variable prompt text appears in argv. The Claude system instruction is static and server-owned. Shim prompts travel entirely through stdin.

2. **Authentication boundary.** Construct a provider environment sufficient for the verified subscription flow. Preserve the required OS, home, configuration and credential-store variables. Exclude inherited API keys, authentication overrides and alternative provider settings. Do not fall back to API credentials.

3. **Claude isolation.** Require the verified isolation flags, empty scratch working directory, no session persistence and the expected tool-free initialisation. Fail closed if the installed CLI does not support the required configuration. These measures reduce agent capabilities. They do not provide an OS-level sandbox.

4. **Data minimisation.** Send only selected prose for shipped actions. No automatic background generation, document-wide context, file reads, image payloads or project context. Disclose provider transmission before first use through the visible AI setup or action menu.

5. **Untrusted output.** Render provisional and final model text through escaped React text nodes. Build only explicitly supported ProseMirror operations. No generated HTML, arbitrary markdown insertion or agent-selected document positions.

6. **Local HTTP boundary.** Guard every `/api/ai/*` route. Require a loopback peer and validate the parsed Host against supported local hosts and the actual app port. For POST, require `X-Snapdoc-AI: 1` and a permitted same-origin browser Origin. Reject cross-origin and opaque origins. Avoid permissive CORS. Verify any Vite development proxy behaviour separately.

7. **Logging.** Log a single bounded metadata record per run.

```ts
{
  runId,
  feature,
  provider,
  model,
  promptVersion,
  status,
  ms,
  inChars,
  outChars,
}
```

Never log selected text, answers, user instructions, raw CLI result objects, stderr, login URLs or credentials. Sanitize unexpected exceptions before they reach the application's generic Fastify error logger.

8. **Resource limits.** Enforce route-specific body caps, bounded queues, output limits, deadlines and process cleanup. The AI adapter cannot obtain an export slot or access the database through its request interface.

## 9. Determinism and tests

AI is outside the deterministic rendering boundary.

`/print`, `compose()`, `packages/markdown`, the PDF renderer and the export worker never import AI code. The accepted result enters normal persisted markdown through the existing editor update flow.

The existing save machinery remains authoritative for draft persistence, `If-Match`, conflicts, automatic versions and export snapshots.

A pending AI suggestion has no effect on export. Accepting a suggestion after export starts has no effect on the immutable version already being rendered.

### Fake adapter and demo

`FakeAiAdapter` provides:

- Sanitised event recordings for CLI parser fixtures.
- Deterministic normalised text streams for editor and route tests.
- Configurable delays, failure and cancellation scenarios for tests.
- One polished procedural example for the README.
- Additional recorded rewrite, shorten and grammar examples where available.

Demo mode always displays **AI demo** and identifies the responses as recorded.

The chip offers **Copy example paragraph**. The reviewer pastes it into the document, selects it and runs Turn into steps. Copying the example never changes the document automatically.

For unmatched demo input, explain that this demo uses recorded examples and provide the example again. No silent substitution of unrelated text.

PowerShell demo startup:

```powershell
$env:AI_ADAPTER = 'fake'
npm start
```

POSIX demo startup:

```sh
AI_ADAPTER=fake npm start
```

Keep the ordinary `npm install && npm start` path unchanged.

### Verification matrix

| Suite | What it proves | In verify |
| --- | --- | --- |
| `claudeCli.test.ts` | Exact argv, stdin-only user content, executable resolution, auth parsing, bounded NDJSON, byte-split UTF-8, observed event shapes, isolation failure, `is_error` handling | Yes |
| `spawn.test.ts` | Spawn failure, timeouts, cancellation, cleanup, bounded stdout, child fixture termination | Yes |
| `prompts.test.ts` | Feature-specific caps, untrusted input encoding, output contracts | Yes |
| `routes/ai.test.ts` | Status, refresh throttling, guards, body limits, 503/429, SSE framing, malformed completion and queue release | Yes |
| `ai-http.test.ts` | Real socket remains alive after POST body completes, disconnect reaches adapter, abort during queueing, shutdown with active stream | Yes |
| `selection.test.ts` | Partial selections, uniform marks, mixed marks, links, code, inline images, raw nodes, tables and whole-paragraph boundaries | Yes |
| `replacement.test.ts` | Exact replacement range, preserved whitespace and marks, ordered-list schema validity, codec round-trip, adjacent-list rejection | Yes |
| `ai.e2e` | Preview, Accept, Discard, Retry, stale result, cancellation, focus, undo isolation, persistence, unavailable and demo modes | Yes |
| `command.test.ts` | Stub shim protocol and cancellation | When shim ships |
| `npm run test:ai:live` | Real provider behaviour and timing | No, opt-in |

Run ordinary proof suites with real AI discovery disabled. Inject the fake for AI integration tests. The verification command never calls a real agent.

### Required acceptance scenarios

1. Select a phrase in the middle of a sentence. Rewrite and Accept. The prefix and suffix remain unchanged.
2. Select uniformly bold text. Fix grammar. The replacement remains bold.
3. Attempt an unsupported mixed or structural selection. No process starts.
4. Stage a suggestion. Export or save. The original document is used.
5. Discard a suggestion. The document, revision and AI-related version count remain unchanged.
6. Edit the document during streaming. The run is cancelled and a late result cannot be accepted.
7. Switch documents during streaming. Nothing appears in the newly mounted editor.
8. Type, accept a suggestion, immediately type again. Each Undo isolates the intended operation.
9. Accept Turn into steps. The output is an editable native ordered list. Reload and confirm persisted structure. In a separate same-session test, Undo restores the original paragraph.
10. Interrupt the stream before its terminal result. Partial text cannot be accepted.
11. Open the application without Claude installed. Core editing, saving and exporting continue normally.
12. Run the existing PDF determinism and load checks with the AI integration present.

For canonical fixtures, assert exact markdown bytes after Undo. For noncanonical source documents, respect the existing first-edit normalisation contract and assert restored document structure.

### Live check

Perform a short manual live smoke during core development. Record the CLI version, authentication mode, isolation result, elapsed time and cancellation outcome.

A permanent automated live suite is below the line and requires `SNAPDOC_LIVE_AI=1`. Do not make network latency a deterministic CI assertion.

## 10. Cut list (value per hour)

Gate: `p0-complete` exists and phase 5 has landed. Preserve the approved insertion point before phase 6. Monday's three hours of phase 8 remain protected.

| Rank | Item | Hours | Cumulative |
| --- | --- | ---: | ---: |
| 1 | Exact production CLI probe, authentication environment and cancellation check | 0.25 | 0.25 |
| 2 | Contracts, port, Claude adapter, probe cache, fake, bounded process runner, guard, limiter, routes, SSE client and core tests | 2.00 | 2.25 |
| 3 | Toolbar actions, eligibility, streaming review card, decorations, validated inline replacement, history isolation, stale-run handling and editor tests | 1.50 | 3.75 |
| 4 | **Turn into steps** with native list construction, validation, preview, codec tests and Undo | 0.75 | 4.50 |
| 5 | Status chip, login command, timeboxed in-app login probe and fallback | 0.25 | 4.75 |
| 6 | Labelled README demo, focused fixture and final end-to-end regression check | 0.50 | **5.25** |
| | **Ship line** | **5.25** | |
| | Contingency for integration defects only | 0.50 | **5.75 maximum** |
| 7 | Shim adapter, protocol, prompt, checker and tests | 1.50 | |
| 8 | Ask on an eligible selection | 0.50 | |
| 9 | Cursor pill and Continue writing | 0.50 | |
| 10 | Read-only Explain | 0.50 | |
| 11 | `/ai` in phase 7's slash menu | 0.25 | |
| 12 | Automated opt-in live smoke and fixture recorder | 0.50 | |

The estimates assume existing editor history, codec and test infrastructure are directly reusable. No core architecture changes are budgeted.

### Checkpoints and cuts

| Checkpoint | Required evidence | If missing |
| --- | --- | --- |
| 0.25 h | Usable isolated production CLI path | Stop live integration until verified. Continue only with clearly labelled fake development if worthwhile |
| 2.25 h | A complete guarded request streams and cancels correctly | Cut automated login and additional UI polish |
| 3.75 h | Safe inline Accept, Discard and independent Undo | Cut Turn into steps before compromising editor safety |
| 4.50 h | Native steps conversion passes structure and undo tests | Remove the action if it cannot pass |
| 5.25 h | README demo and regression checks green | Spend contingency only on release defects |
| 5.75 h | Complete verified feature | Disable or remove unfinished AI functionality |

### Shrink rule

If `p0-complete` slips past Sunday 15:00, or phase 5 consumes the available buffer, prioritise the safe inline pipeline, copy-command setup and labelled demo. Omit structural conversion when necessary.

If the core pipeline cannot be verified, ship without AI.

Never reduce P0 coverage, the load script, the submission note, the fresh-clone check or the protected submission window to accommodate this plan.

## 11. Risks and open decisions

| # | Risk or unverified item | Mitigation |
| --- | --- | --- |
| R1 | Plain-output CLI event shape differs from P2 | Exact argv probe first. Keep final-only rendering as a fallback |
| R2 | Three to five seconds of process startup | Immediate visible progress, Cancel and streamed text when available. No process pool |
| R3 | Subscription authentication depends on unexpected environment configuration | Verify the restricted environment and recognised authentication mode. Fail closed |
| R4 | Windows process-tree cancellation leaves descendants | Terminate the tree before direct fallback, verify with a disposable fixture |
| R5 | Headless login needs terminal interaction | Ten-minute probe, reliable copy-command flow |
| R6 | Rate-limit terminal error shape is unknown | Map only observed errors. Treat other terminal failures generically |
| R7 | ProseMirror history groups neighbouring typing | Explicit boundaries and rapid-typing tests |
| R8 | List conversion merges surrounding lists or changes codec structure | Strict paragraph eligibility, neighbour checks and round-trip verification |
| R9 | Model changes meaning or invents actions | Narrow prompts, complete visible review and explicit Accept |
| R10 | Preview becomes stale after user actions | Invalidate on any document mutation and retire runs on teardown |
| R11 | AI consumes time required for the main assignment | Hard checkpoints, 5.75-hour ceiling and removal of unfinished functionality |
| R12 | Researchers or reviewers mistake the fake for live inference | Persistent demo label, exact examples, no automatic fallback |

### Candidate decisions retained

| # | Decision |
| --- | --- |
| 1 | Markdown editor only. Placement between phase 5 and phase 6, after `p0-complete`, approved 2026-12-12 |
| 2 | Independent POST streamed as SSE, separate from `/api/events` |
| 3 | `haiku` by default, `sonnet` for later long Ask instructions, server-side `AI_MODEL` override |
| 4 | Two running requests, two queued, `429` beyond capacity |
| 5 | Accepted AI edits participate in normal automatic versions and create no dedicated version |
| 6 | One process per request for the user-built shim |
| 7 | README offers a clearly labelled fake demo |
| 8 | Sign-in guidance is accessible from the app, with automated launch conditional on verification |
| 9 | Other agents integrate through the documented shim path below the ship line |
| 10 | Inclusion in the submission note and video is decided during the final demo review |

### Definition of done

A reviewer can start snapdoc without configuring an AI provider, open an existing guide, edit it, save it and export it exactly as before.

With a compatible signed-in Claude CLI or explicit fake mode, the reviewer can select prose, preview a suggestion and accept it as an ordinary editable document change. One Ctrl+Z reverses that change. Discard leaves the document untouched. A pending suggestion never enters an export.

The strongest optional demonstration is a paragraph becoming an editable numbered procedure, with the same history, persistence and deterministic export guarantees as a list written by hand.
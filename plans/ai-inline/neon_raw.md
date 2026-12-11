# Inline AI Plan for snapdoc (Local Claude Code CLI)

## Context & Constraints

- **Priority order:** Phases 3–4 (PDF renderer, export queue, `npm run verify`, tag `p0-complete` targeted Sun 13:00) and Phase 8 submission hardening (Mon 15:00 deadline) always come first. Inline AI is strictly additive and never blocks or couples to P0.
- **Zero keys, zero paid APIs, graceful absence:** AI runs exclusively through the user's locally installed, signed-in Claude Code CLI (`claude -p`), spawned by the Fastify server. If `claude` is absent or signed out, AI UI is hidden and the rest of snapdoc runs identically.
- **Hard invariants preserved:**
  - Markdown AI edits enter Tiptap via `markdownToPM()` in a single ProseMirror transaction and serialize through the existing codec and save loop.
  - Screenshot AI annotations land as ordinary `EditItem` entries (`rect`, `ellipse`, `arrow`, `text`, `blur`, and later `step`) via a single atomic `history.commit()`—never baked pixels—and render through the existing single `draw()` / `compose()` path.
  - AI never runs during PDF export; PDF determinism guarantees remain untouched.

---

## 1. Architecture: Port / Adapter & Streaming Transport

### Transport Decision: Per-Request `POST` SSE vs. Shared `/api/events`

**Decision: Use per-request `POST` streamed responses (`Content-Type: text/event-stream`) via `fetch()` + `ReadableStream`, NOT the shared `/api/events` export SSE stream.**

Reasoning against the HTTP/1.1 6-connections-per-host limit:
- **Connection budget:** One tab holds 1 persistent connection for Phase 4's `/api/events` (export queue). Enforcing at most **1 active AI stream per tab** consumes 1 transient connection only while a generation is in flight, leaving **4 free connections** for `PUT /api/docs/:id`, edit saves, image loads, and export triggers.
- **Native cancellation:** Closing a `fetch()` stream via `AbortController` immediately closes the underlying HTTP socket, triggering Fastify's `req.raw` close event and killing the spawned `claude` child process with zero extra cancel-endpoint choreography or leaked-run reaper logic.
- **Zero coupling to Phase 4:** Another agent is actively building `/api/events` right now. Keeping AI on `/api/ai/*` avoids merge conflicts and prevents a stalled AI run from affecting export event delivery.
- **Why `fetch()` POST instead of `EventSource`:** `EventSource` is GET-only and cannot carry JSON request bodies (selection text, surrounding context, OCR word tables). Standard `text/event-stream` framing parsed incrementally from `response.body.getReader()` gives SSE semantics with POST bodies and custom anti-CSRF headers.

### Data Flow

```
Browser (Tiptap / Konva)                     Fastify Server (127.0.0.1)                     Local Claude CLI
------------------------                     --------------------------                     ----------------
1. POST /api/ai/markdown                     2. Guard: loopback + Host + Origin
   or POST /api/ai/image                        + X-Snapdoc-AI header
   (JSON body, AbortSignal)                  3. Validate zod contract
                                             4. Acquire semaphore slot (max 2)
                                             5. Assemble prompt + prep image (if any)
                                             6. AiPort.stream(req, signal) ───────────────► spawn(claude.exe, argv,
                                                                                              { shell: false })
                                                write 1 JSONL user turn to stdin ─────────► --input-format stream-json
                                                stdin.end()
                                                                                            --output-format stream-json
                                             7. Parse NDJSON stdout ◄──────────────────────   --verbose
   ◄── SSE: event: meta   { runId, model }      stream_event (text_delta /                    --include-partial-messages
   ◄── SSE: event: delta  { text }                input_json_delta)
   ◄── SSE: event: result { output, ... }       result (final text / structured JSON)
   ◄── SSE: event: done   {}                 8. Validate & ground output (OCR snap / clamp)
                                             9. Release slot, clean up child process
```

### Module Layout (Aligned to Existing Monorepo)

```
packages/contracts/src/
  ai.ts                          # Zod schemas for AI status, requests, SSE events, outputs
  index.ts                       # Re-export ai.ts + add api.ai.* route helpers

apps/server/src/
  ai/
    port.ts                      # AiPort interface, AiStreamEvent union, AiErrorCode
    probe.ts                     # Windows/POSIX binary resolution + `claude --version` / `auth status` + TTL cache
    claudeCliAdapter.ts          # Concrete AiPort spawning resolved claude.exe with isolated flags
    fakeAdapter.ts               # Deterministic AiPort replaying recorded NDJSON fixtures
    limiter.ts                   # Bounded concurrency semaphore (maxConcurrent, maxQueued)
    imagePrep.ts                 # Read doc image, optionally composite blur/crop, downscale <= 1568px, base64
    grounding.ts                 # OCR word-box union/snap, visual-box fallback clamp, arrow/callout geometry
    security.ts                  # Loopback, Host, Origin, and X-Snapdoc-AI Fastify preHandler
    prompts/
      index.ts                   # PROMPT_VERSION, feature prompt registry, XML boundary helper
      markdown.ts                # System prompts & context assemblers for markdown features
      image.ts                   # System prompts, context assemblers & JSON schemas for image features
  routes/
    ai.ts                        # GET /api/ai/status, POST /api/ai/status/refresh,
                                 # POST /api/ai/markdown, POST /api/ai/image
  app.ts                         # Wire AiService (adapter chosen via AI_ADAPTER env) + onClose cleanup

apps/web/src/
  ai/
    useAiStatus.ts               # Polls/caches GET /api/ai/status; returns { available, status, refresh }
    streamClient.ts              # fetch() POST SSE parser with AbortController + typed events
  editor/ai/
    AiDiffPlugin.ts              # ProseMirror plugin holding staged suggestion decoration & range mapping
    AiBubbleMenu.tsx             # Selection action trigger + streaming inline diff / explain card
    AiPromptBar.tsx              # Collapsed-cursor / `/ai` prompt pill & streaming preview widget
    useMarkdownAi.ts             # Orchestrates active stream, abort, single-tx accept, reject
  annotate/ai/
    useImageAi.ts                # Orchestrates OCR word cache + AI redaction/callout/caption streams
    AiCalloutBar.tsx             # Floating prompt bar in ImageEditor for auto-callouts
    AiPreviewOverlay.tsx         # Renders staged EditItem[] on Konva using real tool.draw() at alpha 0.7
  annotate/store.ts              # Add atomic `addItems(items: EditItem[]): void` (1 history.commit)
```

### Core Server Port & Contracts

```ts
// apps/server/src/ai/port.ts
export type AiModelAlias = 'haiku' | 'sonnet' | 'opus';

export type AiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mediaType: 'image/png' | 'image/jpeg'; base64: string };

export interface AiRequest {
  runId: string;
  feature: AiFeatureId;
  model: AiModelAlias;
  systemPrompt: string;
  userContent: AiContentPart[];
  /** When set, passed via `--json-schema`; adapter parses StructuredOutput JSON. */
  jsonSchema?: Record<string, unknown>;
  /** Wall-clock deadline in ms. */
  timeoutMs: number;
  /** Optional low/medium effort flag where supported. */
  effort?: 'low' | 'medium';
}

export type AiStreamChunk =
  | { type: 'init'; tools: string[]; model?: string }
  | { type: 'text_delta'; text: string }
  | { type: 'json_delta'; partialJson: string }
  | {
      type: 'result';
      text: string;
      /** Populated when jsonSchema was supplied (parsed from StructuredOutput / result). */
      structured?: unknown;
      durationMs: number;
      costUsd?: number;
    };

export type AiStatusReason =
  | 'ready'
  | 'disabled'
  | 'not_installed'
  | 'not_logged_in'
  | 'probe_failed';

export interface AiAvailability {
  available: boolean;
  reason: AiStatusReason;
  provider: 'claude-cli' | 'fake' | 'none';
  version?: string;
  checkedAt: string;
}

export interface AiPort {
  readonly provider: 'claude-cli' | 'fake';
  getStatus(opts?: { force?: boolean }): Promise<AiAvailability>;
  stream(req: AiRequest, signal: AbortSignal): AsyncIterable<AiStreamChunk>;
  /** Kills all in-flight child processes during Fastify onClose. */
  dispose(): Promise<void>;
}
```

### Exact Claude CLI `argv` (Verified Flag Set)

Constructed by `buildClaudeArgv(req)` in `apps/server/src/ai/claudeCliAdapter.ts`:

```ts
export function buildClaudeArgv(req: AiRequest): string[] {
  const argv: string[] = [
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
    '--system-prompt', req.systemPrompt,
  ];
  if (req.jsonSchema) {
    argv.push('--json-schema', JSON.stringify(req.jsonSchema));
  }
  if (req.effort) {
    argv.push('--effort', req.effort);
  }
  // Additional hardening flags to verify in a 2-min pre-flight check (see Section 10):
  // '--permission-mode', 'dontAsk', '--permission-prompts', 'none', '--max-budget-usd', '0.25'
  return argv;
}
```

> **Note:** `--bare` is explicitly **not** used because it ignores OAuth and keychain credentials, breaking `claude.ai` subscription sign-in. Prompt text, document excerpts, OCR words, and base64 images are **never** passed in `argv`; they are written as one JSON line to `child.stdin`.

### Single-Undo Batch Commit in `apps/web/src/annotate/store.ts`

`EditorState` currently exposes `addItem(item, opts)` (one `commit()` per call). Add:

```ts
addItems(items: EditItem[]): void {
  if (items.length === 0) return;
  const present = get().history.present;
  const next: EditLayer = { ...present, items: [...present.items, ...items] };
  set((s) => ({
    history: commit(s.history, next),
    selectedId: items[items.length - 1]?.id ?? s.selectedId,
  }));
}
```

This guarantees an entire AI batch (e.g., 4 redaction boxes or an arrow + highlight + label) creates one history entry and reverses cleanly with one `Mod+Z`, without relying on the 1000 ms `COALESCE_MS` window.

---

## 2. Prompts, Context Assembly & OCR + Vision Grounding

### Prompt Registry (`apps/server/src/ai/prompts/`)

All prompts live server-side in one versioned module (`export const PROMPT_VERSION = '2026-12-12.1'`). The browser never sends raw system prompts or prompt templates—only typed feature IDs and structured inputs validated by `packages/contracts/src/ai.ts`.

Every user-content payload wraps untrusted fields in explicit XML delimiters (`escapeTag()` strips/escapes closing tags so document content cannot break out):
- `<doc_outline>...</doc_outline>`
- `<context_before>...</context_before>`
- `<selection>...</selection>`
- `<context_after>...</context_after>`
- `<ocr_words>...</ocr_words>`
- `<user_instruction>...</user_instruction>`

### Feature Matrix: Context, Caps, Model & Output Contract

| Feature | Context Sent | Hard Size Caps | Default Model | Output Contract |
| --- | --- | --- | --- | --- |
| `rewrite`, `shorten`, `fix_grammar` | `selection`, `before`, `after`, `outline` | selection <= 12,000 chars; before/after <= 1,500 chars each; outline <= 40 headings (2,000 chars) | `haiku` (`effort: low`) | **Free-text Markdown stream** (`text_delta`). System prompt forbids preamble/chat and outer code fences. Post-processor strips accidental outer ```` ```markdown ```` fences when selection is not a fenced block. |
| `explain` | `selection`, `before`, `outline` | selection <= 12,000 chars; before <= 1,500 chars | `haiku` | **Free-text Markdown stream** (concise 1–3 paragraph explanation shown in popover; optionally insertable as blockquote). |
| `continue` | `before`, `after`, `outline` | before <= 4,000 chars; after <= 800 chars; outline <= 2,000 chars | `haiku` | **Free-text Markdown stream** continuing the style/structure without repeating `<context_before>` or `<context_after>`. |
| `slash_ai` (`/ai ...`) | `instruction`, `before`, `after`, `outline`, optional `selection` | instruction <= 1,000 chars; before <= 3,000; after <= 1,000 | `haiku` (or `sonnet` if instruction > 250 chars) | **Free-text Markdown stream** (replacement if selection present, else insertion). |
| `screenshot_to_steps` | **Composited (redacted + cropped)** image + `outline` + `before` + optional `instruction` | 1 image <= 1568 px long edge; before <= 1,500 chars; instruction <= 500 chars | `sonnet` | **Free-text Markdown stream** producing numbered steps matching existing doc numbering/heading style. |
| `describe_screenshot` | **Composited (redacted + cropped)** image + `outline` + optional `instruction` | 1 image <= 1568 px long edge; outline <= 1,500 chars | `sonnet` | **Free-text Markdown stream** (2–4 concise factual sentences or bullets). |
| `alt_and_caption` | **Composited (redacted + cropped)** image + `outline` | 1 image <= 1568 px long edge | `haiku` | **`--json-schema`**: `{ alt: string (<=125 chars), caption: string (<=220 chars) }`. |
| `suggest_redactions` | Image (with *existing* blur boxes already masked, uncropped or current crop) + **OCR word/line table** + existing blur boxes summary | 1 image <= 1568 px; <= 400 OCR words (~1,500 tokens) | `sonnet` | **`--json-schema`**: array of semantic redaction targets (`ocr_span` or `visual_box`), grounded server-side to `BlurItem[]`. |
| `auto_callout` | Image (current crop + existing items summary) + **OCR word/line table** + `instruction` | 1 image <= 1568 px; <= 400 OCR words; instruction <= 500 chars | `sonnet` | **`--json-schema`**: array of semantic targets (`highlight` / `arrow` / `label` / `step`) anchored to OCR word IDs or normalized boxes, converted server-side to `EditItem[]`. |

### Deep Design: Combining Tesseract OCR Word Boxes + Vision Coordinates

**The core problem:** Vision models internally downscale high-resolution screenshots (e.g., 2560x1440 or 3840x2160) and predict approximate pixel boxes that commonly drift by 10–40 px. For redactions, 10 px of drift leaks characters of a secret; for callouts ("highlight the Save button"), drift makes the box sit awkwardly off-center. Meanwhile, Spike S4 proved `tesseract.js` returns native-pixel word boxes (`data.blocks[].paragraphs[].lines[].words[]`) in ~2.7 s on 2560x1440 with zero network calls—but regex alone misses semantic PII (customer names, addresses, custom tokens, avatars, QR codes) and cannot interpret natural-language prompts like "highlight the Save button".

**Hybrid two-layer grounding pipeline (`apps/server/src/ai/grounding.ts`):**

1. **Build an indexed OCR line/word table (in native pixels):**
   Each non-empty word (`confidence >= 30`, capped at 400 words) gets a dense integer ID `0..N-1`. Words are grouped by line and serialized compactly into `<ocr_words>`:
   ```text
   IMAGE_NATIVE: 2560x1440
   L0 [576,425,979,444]: W0="IBAN" W1="DE89" W2="3704" W3="0044" W4="0532" W5="0130" W6="00"
   L1 [574,520,760,542]: W7="Account" W8="Holder:" W9="Priya" W10="Nair"
   L2 [1820,1280,1912,1308]: W11="Save" W12="Changes"
   ```
   Sending line boxes + word IDs lets Claude see both the visual layout in the image and exact addressable tokens in `<ocr_words>`.

2. **Schema forces OCR-anchor-first, normalized-box-second:**
   ```ts
   // For suggest_redactions (--json-schema)
   export const AiRedactionOutputSchema = z.object({
     redactions: z.array(
       z.discriminatedUnion('anchor', [
         z.object({
           anchor: z.literal('ocr_words'),
           wordIds: z.array(z.number().int().nonnegative()).min(1).max(30),
           category: z.enum(['pii', 'financial', 'secret', 'identifier', 'other']),
           label: z.string().max(60),
           confidence: z.enum(['high', 'medium']),
         }),
         z.object({
           anchor: z.literal('visual_box'),
           /** Normalized 0..1000 space (independent of vision downscale). */
           box1000: z.object({
             x: z.number().min(0).max(1000),
             y: z.number().min(0).max(1000),
             w: z.number().positive().max(1000),
             h: z.number().positive().max(1000),
           }),
           category: z.enum(['pii', 'financial', 'secret', 'face_avatar', 'qr_barcode', 'other']),
           label: z.string().max(60),
           confidence: z.enum(['high', 'medium']),
         }),
       ]),
     ).max(30),
   });
   ```

   And for `auto_callout`:
   ```ts
   export const AiCalloutOutputSchema = z.object({
     callouts: z.array(
       z.object({
         anchor: z.enum(['ocr_words', 'visual_box']),
         wordIds: z.array(z.number().int().nonnegative()).optional(),
         box1000: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(),
         /** Deterministic padding preset around text when highlighting a UI control. */
         expand: z.enum(['tight', 'button', 'input', 'card']).default('button'),
         kind: z.enum(['rect', 'ellipse', 'arrow_with_label', 'step_badge']),
         label: z.string().max(80).optional(),
         /** Preferred side for arrow origin / text plate; geometry engine avoids image edges. */
         side: z.enum(['top', 'right', 'bottom', 'left']).default('top'),
       }),
     ).max(8),
   });
   ```

3. **Deterministic server-side geometry & snapping:**
   - **`ocr_words` anchor:** Look up each `wordId` in the server-validated OCR word map (ignore out-of-range IDs), compute the exact native-pixel union `Box`, then apply safety padding:
     - Redactions: `padX = Math.max(8, Math.round(W * 0.004))`, `padY = Math.max(6, Math.round(H * 0.004))`, clamped to `[0, W] x [0, H]`, then passed through `snapBoxOut()` from `@snapdoc/annotate`. (Addresses S4's caveat that Tesseract boxes can be slightly loose/uneven.)
     - Callouts: `expand` maps deterministically to native-pixel padding scaled to image width (`tight`: `+0.4%`, `button`: `+1.2% x, +0.8% y`, `input`: `+0.8% x, +0.6% y`, `card`: `+2.0%`).
   - **`visual_box` fallback:** Convert `box1000` to native pixels `(x/1000 * W, y/1000 * H, ...)`. For **redactions**, check every OCR word whose center lies inside (or overlaps > 40% with) the box and expand the box to union those whole words—preventing half-clipped glyphs from leaking. Add 10% safety padding on all sides and `snapBoxOut()`.
   - **Deduplication & merging:** Drop suggestions with IoU > 0.65 against existing `EditLayer` blur items or P1.2 deterministic regex suggestions; merge overlapping redactions on the same line.
   - **Arrow & label placement:** Using `defaultsForImage(W)` from `packages/annotate/src/layer.ts`, place the arrow tip (`to`) on the midpoint of the target box's chosen edge (offset outward by `2 * strokeWidth`), place the tail (`from`) `Math.round(W * 0.07)` px away on that side (auto-flipping side if `< 8%` from image boundary), and place `TextItem` (with readable `plate: '#111827'` and light text) just past `from`.
   - **Result:** Every item returned to the client is already a schema-valid `EditItem` (`BlurItem`, `RectItem`, `EllipseItem`, `ArrowItem`, `TextItem`) in native pixels.

---

## 3. How Images Reach the CLI

Based on verified CLI behavior, images reach Claude **strictly in-memory over stdin via `--input-format stream-json`**, with **zero temporary files on disk** and **zero `--tools Read` / `--add-dir` permissions**.

### Exact Stdin Wire Format

```json
{"type":"user","message":{"role":"user","content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":"<base64>"}},{"type":"text","text":"<assembled prompt>"}]}}
```

The adapter writes this single JSON line + `\n` to `child.stdin` and immediately calls `child.stdin.end()`.

### Server-Side Image Preparation (`apps/server/src/ai/imagePrep.ts`)

1. **Server-side lookup only:** The browser sends `{ docId, imageName, layerOverride?: EditLayer }`. The server resolves the image via `findImage(ctx, docId, imageName)` (reusing existing `DocIdSchema` / `ImageNameSchema` validation—never accepts arbitrary paths).
2. **Privacy-aware compositing before encoding:**
   - For **doc-facing features** (`screenshot_to_steps`, `describe_screenshot`, `alt_and_caption`): if the image has a saved `EditLayer` (or unsaved `layerOverride` from the open editor) containing `crop` or `blur` items, run `compose()` from `@snapdoc/annotate` first. **Why:** redacted IBANs/keys/PII are physically destroyed before leaving the server into Claude, and descriptions match the author's cropped view.
   - For **`suggest_redactions`**: mask *already-applied* `blur` items (so Claude doesn't re-suggest them) while leaving unredacted pixels visible.
   - For **`auto_callout`**: apply active `crop` (if set, adjusting OCR coordinates into cropped space or keeping full-image coords and passing crop bounds—simpler: send full image with existing blurs masked and pass `crop` box in prompt metadata so all coordinates stay strictly in native full-image space matching `EditLayer`).
3. **Downscale & byte cap:**
   - Downscale images whose `max(width, height) > 1568` using `@napi-rs/canvas` (already proven in repo spikes/goldens; promote to `apps/server/package.json` dependency). Aspect ratio is strictly preserved.
   - Encode as PNG (`image/png`) for crisp UI text. If PNG exceeds **3.0 MB** (~4.0 MB base64), fall back to JPEG quality `85` (`image/jpeg`). Hard reject with `413 image_too_large` if still > 3.5 MB encoded bytes.
   - Downscaling never breaks coordinate accuracy because OCR word boxes are stored in native pixels and visual-box fallbacks use normalized `0..1000` coordinates.

---

## 4. Cancellation, Concurrency, Timeouts & Process Cleanup (Windows Included)

### Concurrency Limiter (`apps/server/src/ai/limiter.ts`)

- **Global cap:** `AI_MAX_CONCURRENT = 2` live `claude` processes (env-overridable, clamped `1..4`), `AI_MAX_QUEUED = 2`.
- **Overflow behavior:** If 2 running and 2 queued, immediately return HTTP `429` (`{ error: 'ai_busy', message: 'Another AI request is already running. Try again in a moment.' }`).
- **Abort while queued:** If the client cancels while waiting in the queue, remove it from the queue immediately without ever spawning a process.
- **Client cap:** `useMarkdownAi` and `useImageAi` each hold one `AbortController`; starting a new request automatically aborts the prior one.

### Multi-Stage Timeouts

| Stage | Timeout | Purpose |
| --- | --- | --- |
| Startup / first stdout line | `20 s` | Detects hung CLI startup, unexpected auth prompts, or broken binary |
| Inter-chunk idle timeout | `25 s` | Detects stalled API stream mid-response |
| Total wall-clock timeout | `60 s` (text) / `90 s` (vision) | Hard ceiling per invocation |

Timers reset/clear deterministically on every chunk and on stream exit.

### Cancellation Propagation & Process Tree Cleanup

1. **Fastify disconnect detection:** On `POST /api/ai/*`, create a request `AbortController`. Attach a listener on `req.raw.once('close', () => { if (!reply.raw.writableEnded) ac.abort(new Error('client_disconnected')); })`.
2. **Active process registry:** `ClaudeCliAdapter` tracks every spawned `ChildProcess` in a `Set<ChildProcess>`. Fastify's `app.addHook('onClose', () => aiService.dispose())` kills all active children on server shutdown or test teardown.
3. **Cross-platform kill helper (`killChildTree(child)`):**
   - Spawn always uses `{ shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }`. Because we resolve the real `claude.exe` on Windows (never `claude.cmd`), `child.pid` is the actual Claude process, not an intermediate `cmd.exe`.
   - **On POSIX (`darwin`/`linux`):** spawn with `detached: true` so the child leads its own process group. Kill with `process.kill(-child.pid, 'SIGTERM')`, escalating to `SIGKILL` after `2,000 ms` if still alive.
   - **On Windows (`win32`):**
     1. Destroy `child.stdin`, `child.stdout`, `child.stderr` pipes so the child cannot block on I/O.
     2. Call `child.kill()` (`TerminateProcess` on the direct PID).
     3. Also invoke `spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' })` as a best-effort tree cleanup in case `claude.exe` spawned helper processes (ignore exit code `128`, which means the process already exited).
     4. Wait for the `close` event with a `3,000 ms` hard deadline so shutdown never hangs.

---

## 5. Availability Detection, Caching & UI Behavior

### Binary Resolution (`apps/server/src/ai/probe.ts`)

1. If `AI_ENABLED === 'false'` or `AI_ADAPTER === 'none'`: immediately return `{ available: false, reason: 'disabled', provider: 'none' }`.
2. If `AI_ADAPTER === 'fake'`: return `{ available: true, reason: 'ready', provider: 'fake', version: 'fake-1.0' }`.
3. Resolve executable without invoking a shell:
   - Check `process.env.CLAUDE_BIN` first (must exist and, on Windows, end with `.exe`).
   - Otherwise walk `process.env.PATH` entries in pure Node (`path.delimiter` split, `fs.existsSync`):
     - **Windows:** look for `claude.exe` directly; if `claude.cmd` or `claude.ps1` is found first (standard npm global shim), resolve `<shimDir>\node_modules\@anthropic-ai\claude-code\bin\claude.exe` and verify it exists. Also check fallback native locations (`%LOCALAPPDATA%\Programs\claude\claude.exe`, `%USERPROFILE%\.local\bin\claude.exe`). Never return a `.cmd`/`.bat`/`.ps1` path.
     - **macOS/Linux:** look for executable `claude` (`fs.accessSync(p, fs.constants.X_OK)`) and resolve symlinks via `fs.realpathSync`.
4. Probe commands (both `shell: false`, `windowsHide: true`, timeout `5,000 ms`, plain env—do **not** pass `--bare`):
   - `<claudeBin> --version` → parse version string (e.g. `2.1.336 (Claude Code)`).
   - `<claudeBin> auth status` → parse JSON; check `parsed.loggedIn === true`.

### Caching & Refresh

- **Non-blocking boot:** Server fires `probe()` asynchronously during startup; `npm start` and `/api/health` are never delayed.
- **TTL cache:**
  - `ready`: cached **5 minutes**.
  - `not_logged_in` / `probe_failed`: cached **60 seconds**.
  - `not_installed`: cached **5 minutes** (can be manually refreshed).
- **Endpoints:**
  - `GET /api/ai/status` → returns cached `AiAvailability` (dedupes concurrent in-flight probes with a single shared promise). Never exposes user email, org ID, account ID, or absolute binary paths.
  - `POST /api/ai/status/refresh` → bypasses cache (rate-limited to once per 5 s).
- **Self-healing invalidation:** If a live `claude -p` call fails with an auth error, immediately clear the cache and trigger a fresh probe.

### UI Behavior When Unavailable

- `useAiStatus()` fetches `GET /api/ai/status` once on app mount (fails closed to `{ available: false }` on any error).
- When `available: false`:
  - **No AI buttons, no `/ai` slash entry, no AI callout bar, no error toasts, no console warnings.**
  - P1.2 deterministic OCR "Suggest redactions" continues to work unchanged without AI.
  - Core app behavior, keyboard shortcuts, and tests are 100% unaffected.

---

## 6. Security

1. **Zero shell injection:**
   - Always `spawn(resolvedExe, argv, { shell: false, windowsHide: true })`.
   - User-controlled strings and image bytes travel exclusively on `stdin` as JSON (`--input-format stream-json`), never in `argv`.
   - `--system-prompt` and `--json-schema` come solely from static server-side code.
2. **Zero file-system & tool access:**
   - `--safe-mode --strict-mcp-config --setting-sources "" --tools "" --no-session-persistence` prevents loading user MCP servers, hooks, plugins, `CLAUDE.md`, or built-in tools (`Read`, `Bash`, `Edit`, `WebFetch`, etc.).
   - Child process `cwd` is set to a dedicated empty temp directory (`<os.tmpdir()>/snapdoc-ai-sandbox`) created with restrictive permissions.
   - Child `env` is filtered to a minimal allowlist needed for the binary and OS auth/keychain (exact Windows allowlist flagged for verification in Section 10).
   - Runtime assertion on the CLI `init` event: if `tools` contains anything other than `[]` or `['StructuredOutput']`, abort the child immediately and fail closed with `500 ai_isolation_failed`.
3. **Prompt injection defense (untrusted doc & screenshot content):**
   - All document text, OCR words, and screenshots are untrusted input wrapped in XML tags; system prompts explicitly instruct the model to treat tagged content as data only.
   - Because `--tools ""` is enforced, even a successful prompt injection in a malicious screenshot cannot run commands, read files, or exfiltrate data—it can only influence the staged suggestion text/boxes.
   - **Human-in-the-loop gate:** No AI output is ever written to `document.md` or `EditLayer` automatically. Every change requires explicit Accept.
   - **Output sanitization:** Markdown passes through `markdownToPM()` (ProseMirror schema strips arbitrary HTML/scripts; links checked by `safeOpenHref`). Structured items pass Zod schemas + coordinate clamping + `minMosaicBlock` floor (and malformed blurs fail closed to solid boxes per `packages/annotate`).
4. **No secrets in logs:**
   - Structured log line per run records only `{ runId, feature, model, status, durationMs, inputChars, outputChars, costUsd }`.
   - Never log prompts, document selections, OCR text (which contains IBANs/PANs/secrets), base64 image payloads, or full stdout. On error, log exit code and at most 300 chars of sanitized stderr.
5. **Localhost-only & anti-CSRF / DNS-rebinding (`apps/server/src/ai/security.ts`):**
   - Server binds to `127.0.0.1` by default (never expose `/api/ai/*` on non-loopback requests).
   - Fastify `preHandler` on all `/api/ai/*` routes enforces:
     1. `req.socket.remoteAddress` is loopback (`127.0.0.1`, `::1`, `::ffff:127.0.0.1`), else `403`.
     2. `Host` header matches `/^(localhost|127\.0\.0\.1)(:\d+)?$/i` (blocks DNS rebinding), else `403`.
     3. For `POST /api/ai/*`: require custom header `X-Snapdoc-AI: 1` (forces CORS preflight; blocks simple cross-origin form/fetch attacks) and if `Origin` header is present, require its hostname to be `localhost` or `127.0.0.1`.

---

## 7. Determinism & Testing Strategy

### Fake Adapter & Recorded Fixtures (`apps/server/src/ai/fakeAdapter.ts`)

- Activated via `AI_ADAPTER=fake` (or passed directly into `buildApp({ aiPort })` in tests).
- Replays recorded `claude -p --output-format stream-json` NDJSON fixtures stored under `tests/fixtures/ai/` (keyed by `feature` + optional scenario header `X-Fake-Scenario` in test env only):
  - `rewrite-basic.jsonl`, `shorten-basic.jsonl`, `screenshot-to-steps.jsonl`, `suggest-redactions-sample03.jsonl`, `auto-callout-save.jsonl`, `alt-caption-sample03.jsonl`.
- Supports deterministic fault scenarios: `timeout`, `cli_error`, `auth_expired`, `malformed_json`, `mid_stream_abort`, `unsafe_tool_init` (tests fail-closed isolation check).
- Configurable chunk pacing: `0 ms` in Vitest/CI, `15 ms` if optionally used for local UI testing.

### Test Suites

| Layer | Location | Runs in `npm run verify`? | What It Proves |
| --- | --- | --- | --- |
| **Adapter & CLI unit** | `apps/server/src/ai/claudeCliAdapter.test.ts` | Yes (offline) | Exact isolated `argv` (no `--bare`, no user text in `argv`), `shell: false`, NDJSON parser across arbitrary chunk splits, `StructuredOutput` extraction, Windows `.cmd` → `.exe` resolution, fail-closed abort if unexpected tool appears in `init`. |
| **Prompts & grounding unit** | `apps/server/src/ai/prompts.test.ts`, `grounding.test.ts` | Yes (offline) | Size caps enforced on huge docs, XML tag escaping, fence stripping, `ocr_words` union + padding + `snapBoxOut`, `visual_box` word-overlap snapping, out-of-bounds clamping, deduplication against existing blurs, arrow edge-flip geometry. |
| **Security & limiter unit** | `apps/server/src/ai/security.test.ts`, `limiter.test.ts` | Yes (offline) | Rejects foreign `Origin`, bad `Host`, missing `X-Snapdoc-AI`, non-loopback IP; enforces `maxConcurrent=2` and `429` overflow; abort releases slot; redacted image bytes are masked before `describe_screenshot`. |
| **HTTP / SSE contract** | `apps/server/src/routes/ai.test.ts` | Yes (offline, `FakeAiAdapter`) | `/api/ai/status` states (`ready`, `not_installed`, `not_logged_in`), SSE framing (`meta`/`delta`/`result`/`done`/`error`), `503` when unavailable, client abort triggers `AbortSignal`. |
| **Editor & Annotate E2E** | `tests/ai.e2e.spec.ts` (Playwright, `AI_ADAPTER=fake`) | Yes (offline) | Selection rewrite diff → Accept → single `Ctrl+Z` restores byte-identical markdown; Reject leaves doc untouched; AI redaction batch → Apply → single Undo removes all boxes → reload keeps accepted boxes; `AI_ENABLED=false` renders zero AI controls and zero console errors. |
| **Live smoke test** | `tests/ai.live.test.ts` (`npm run test:ai:live`) | **No (opt-in only)** | Gated on `SNAPDOC_LIVE_AI=1`. Executes 2 real `claude -p` calls (1 `rewrite`, 1 `suggest_redactions` on `billing-redaction-screen.png`), verifies `init` tools isolation, valid JSON schema output, `< 20 s` wall time. |

### Why PDF Determinism Stays 100% Intact

- AI is strictly an authoring assistant in the interactive UI; `/print/:version`, `compose()`, and the export worker never import or call `AiPort`.
- Accepted Markdown edits become ordinary bytes in `document.md`; accepted Konva edits become ordinary `EditLayer` JSON validated by `packages/annotate` and hashed by `layerSha`.
- Therefore `test:roundtrip`, `test:compositor`, `test:parity`, `test:pdf`, `test:determinism`, and `test:load` run identically offline with `AI_ENABLED=false` or `AI_ADAPTER=fake`.

---

## 8. Concrete UX Specification

All AI controls render **only** when `useAiStatus().available === true`.

### Markdown Editor (`apps/web/src/editor/ai/`)

| Feature | Trigger | Loading State | Streaming Display | Accept / Reject | Undo | Error States |
| --- | --- | --- | --- | --- | --- | --- |
| **Selection actions** (`Rewrite`, `Shorten`, `Fix grammar`) | Floating bubble menu on non-empty selection (`AI ▾` button) or `Mod+J` | Anchored card below selection: spinner + `"Thinking…"` + `[Cancel (Esc)]`; selected range tinted via `AiDiffPlugin` decoration | **Inline diff:** original selection styled with muted red strikethrough decoration; streamed replacement renders live in a green-tinted widget immediately below with `[Stop]` | `[Accept (Enter)]` replaces mapped `[from, to]` with `markdownToPM(result)` in **one transaction**; `[Discard (Esc)]` clears plugin state with zero doc edits; `[Retry]` re-runs | Single `Mod+Z` restores exact original selection | Inline error bar inside card (`"Timed out"`, `"Claude busy"`, `"Signed out"`) with `[Retry]` & `[Dismiss]`; document untouched |
| **Explain selection** | Same selection bubble menu → `Explain` | Anchored popover card with shimmer + `[Cancel]` | Streams rendered markdown into popover | `[Insert as quote]` inserts blockquote below selection in one tx; `[Copy]`; `[Close (Esc)]` | Single `Mod+Z` removes inserted quote | Inline error in popover with `[Retry]` |
| **Continue writing / `/ai ...`** | `/ai` in slash menu (Phase 7) or `Mod+J` on collapsed cursor opens inline prompt bar with quick chip `"Continue writing"` | Inline card at cursor: `"Writing…"` + `[Cancel (Esc)]` | Streams markdown live inside an insertion preview widget at the cursor | `[Insert (Enter)]` commits parsed PM slice at cursor in one tx; `[Discard (Esc)]` drops widget | Single `Mod+Z` removes entire inserted block | Inline error bar with `[Retry]` / `[Edit prompt]` |
| **Screenshot → numbered steps** | `"Steps (AI)"` button on `ImageView` hover toolbar (beside `"Edit"`), plus optional non-blocking chip after paste | Inline preview card directly beneath the image node + `[Cancel]` | Streams numbered markdown steps live inside the card | `[Insert below image]` inserts parsed blocks after the image's paragraph in one tx; `[Discard (Esc)]` | Single `Mod+Z` removes all inserted steps | Inline error card below image; image unaffected |

> **Concurrent-edit safety:** `AiDiffPlugin` maps the anchored `[from, to]` range through `tr.mapping`. If the user edits inside the locked selection while a diff is open, the stale diff auto-dismisses with a subtle toast rather than applying to corrupted offsets.

### Screenshot Editor (`apps/web/src/annotate/ai/`)

| Feature | Trigger | Loading State | Streaming Display | Accept / Reject | Undo | Error States |
| --- | --- | --- | --- | --- | --- | --- |
| **AI-suggested redactions** | `"Suggest redactions"` button in `annotate/Toolbar.tsx` | Phase 1 (local P1.2 OCR+regex, ~2.7 s) runs first and shows immediate amber dashed preview boxes. Phase 2 (AI semantic scan, ~5–8 s) shows badge `"AI checking names & secrets…"` + `[Cancel]` | Staged boxes appear as dashed amber preview overlays with hover label pills (`"IBAN · OCR"`, `"Customer name · AI"`), each with a small `×` toggle to deselect | `[Apply N redactions (Enter)]` calls `store.addItems(selectedBlurItems)` → ordinary editable `BlurItem`s; `[Cancel (Esc)]` clears previews | Single `Mod+Z` removes the entire applied batch | If AI fails/times out, deterministic P1.2 OCR boxes remain intact and usable with a subtle toast `"AI scan failed; showing OCR matches"` |
| **Auto-callouts / arrows** | `"AI Callout"` button in `annotate/Toolbar.tsx` (or `Mod+J` in ImageEditor) opens floating prompt bar (`"Highlight the Save button"`) | Spinner inside prompt bar (`"Locating UI elements…"`) + `[Cancel (Esc)]` | Progress indicator while JSON streams; on result, `AiPreviewOverlay` renders staged `EditItem[]` using real `tool.draw()` at `alpha = 0.7` + dashed outline | `[Accept (Enter)]` calls `store.addItems(items)`; `[Refine]` keeps prompt text for tweaking; `[Discard (Esc)]` clears preview | Single `Mod+Z` removes the whole callout batch | Inline error in prompt bar (`"Couldn't find that element"`, `"Timed out"`) with `[Retry]`; canvas remains fully interactive |
| **Alt text & caption** | `"Alt & caption (AI)"` in `ImageView` toolbar or `ImageEditor` inspector | Small popover spinner + `[Cancel]` | Populates editable `Alt text` input + optional `Caption` checkbox/input once structured JSON arrives | `[Apply]` updates Tiptap image `alt` attr (and inserts/replaces italic caption paragraph beneath image in one tx) | Single `Mod+Z` in markdown editor reverts alt + caption | Inline error in popover; existing alt untouched |
| **Describe screenshot** | `"Describe (AI)"` in `ImageView` toolbar | Inline preview card below image + `[Cancel]` | Streams markdown description beneath image | `[Insert below image]` commits in one tx; `[Discard]` | Single `Mod+Z` removes description | Inline error card with `[Retry]` |

---

## 9. Ranked Cut List & "Ship This Much" Line

**Hard schedule gate:** Nothing below starts until `p0-complete` is tagged (Phases 3–4 + `npm run verify` green, target Sun 13:00), Phase 5 (Version History, 3 h—brief's high-signal bonus) is done, and 3 h Monday morning are protected for Phase 8 (fresh-clone check, README, note, demo). Hours are agent-assisted estimates.

| Rank | Item | Est. Hours | Value / Hour Rationale |
| --- | --- | --- | --- |
| **1** | **AI Core Port & Adapter:** `packages/contracts/src/ai.ts`, `AiPort`, `ClaudeCliAdapter` (Windows `.exe` resolver, isolated flags, stream-json parser, abort + Windows tree kill, semaphore, localhost/Origin guard), `FakeAiAdapter`, unit + contract tests | **1.75 h** | Prerequisite for everything; showcases clean port/adapter architecture, security rigor, and testability even when reviewer lacks `claude`. |
| **2** | **Availability Probe & Client Plumbing:** `probe.ts` (`--version`, `auth status`, TTL cache), `/api/ai/status`, `useAiStatus()`, `streamClient.ts`, `store.addItems()` batch undo | **1.00 h** | Guarantees zero-friction graceful hiding when `claude` is absent and atomic batch undo in Konva. |
| **3** | **Markdown Selection Actions (`rewrite`, `shorten`, `fix_grammar`) + Inline Diff UI:** `AiDiffPlugin`, `AiBubbleMenu`, single-tx Accept/Reject/Undo, E2E with fake adapter | **1.50 h** | Highest polish-per-hour; immediately feels like Notion/Linear AI; proves streaming SSE + ProseMirror diff decorations + codec round-trip safety. |
| **4** | **Hybrid OCR + Vision Redactions (`suggest_redactions`):** `imagePrep.ts` (downscale + mask), `grounding.ts` (OCR word-box union + `visual_box` snap), wired into P1.2's staged redaction overlay | **1.25 h** | Directly upgrades Trupeer's signature demo moment (sample 03) by catching semantic PII (names/addresses/unstructured secrets) with pixel-accurate Tesseract boxes. |
| **5** | **Screenshot → Numbered Steps (`screenshot_to_steps`):** Reuses `imagePrep.ts` (with redacted+cropped compositing!) and markdown streaming preview card from #3 | **0.50 h** | Directly mirrors Trupeer's core product ("turn screenshots into step-by-step guides") for minimal incremental effort. |
| | **──────────────── SHIP THIS MUCH LINE (6.00 h total) ────────────────** | **6.00 h** | **Stop here if Sunday evening arrives. Delivers both editors, both text & vision, hybrid OCR grounding, diff UI, and full offline tests.** |
| **6** | **Auto-callouts / Arrows from Prompt (`auto_callout`):** Prompt bar, `AiPreviewOverlay` using real `tool.draw()`, arrow/label geometry engine | **1.75 h** | High visual wow, but highest geometry edge-case surface (overlapping labels, icon-only targets). Take only if #1–#5 are green with buffer. |
| **7** | **Inline `/ai` Slash Command + Continue Writing (`Mod+J`)** | **1.00 h** | Nice daily-use addition; overlaps partially with #3 and couples lightly to Phase 7's slash menu. |
| **8** | **Explain Selection + Alt Text & Caption + Describe Screenshot** | **0.75 h** | Straightforward prompts on existing plumbing, lower demo impact per hour than #3–#5. |
| **9** | **Opt-in Live Smoke Suite (`npm run test:ai:live`) & Fixture Recorder** | **0.50 h** | Helpful for local validation (keep a tiny 15-min manual smoke script during #1; defer polished recorder). |

**Emergency shrink rule:** If `p0-complete` slips past Sun 15:00, cut #4–#9 and ship only **#1 + #2 + #3 (~4.25 h)**—or drop inline AI entirely in favor of P1.1 Version History + P1.2 deterministic OCR + Phase 8 hardening.

---

## 10. Risks, Unverified Assumptions & Open Decisions

### Technical Risks & Unverified Items

| # | Risk / Unverified Assumption | Impact | Mitigation / Quick Check |
| --- | --- | --- | --- |
| **U1** | **Extra hardening flags (`--permission-mode dontAsk`, `--permission-prompts none`, `--max-budget-usd`)** were listed as available CLI flags but **unverified** in combination with the tested isolated flag set under `claude.ai` OAuth sign-in. | Spawn could exit non-zero or reject `--max-budget-usd` on subscription accounts. | Run one 30-second CLI command at start of Task #1 to confirm exact accepted flags; omit any flag rejected under OAuth and rely on `--tools "" --safe-mode --strict-mcp-config --setting-sources ""`. |
| **U2** | **Minimal `env` allowlist on Windows 11** needed for `claude.exe` to read OAuth tokens / Windows Credential Manager. | Over-stripping `env` could break auth (`loggedIn: false`). | Verify once on Windows 11 which env vars (`USERPROFILE`, `LOCALAPPDATA`, `APPDATA`, `HOME`, `TEMP`, `SystemRoot`, `PATH`) are required; default to copying `process.env` minus sensitive app vars if minimal allowlist breaks auth. |
| **U3** | **`claude auth status` exit code & latency when signed out** (verified logged-in output only). | Probe could misclassify `not_logged_in` as `probe_failed` or stall. | Parse JSON regardless of exit code (check `loggedIn === false`), enforce 5 s timeout, treat both as `available: false`. |
| **U4** | **Base64 stdin size ceiling** in `claude -p --input-format stream-json` (2560x1440 PNG was verified, but 3840x2160 4K PNG or >5 MB base64 is **unverified**). | Large 4K screenshots could fail or truncate on stdin. | Downscale to `<= 1568 px` long edge and cap encoded bytes at `3.0 MB` (PNG → JPEG q=85 fallback). |
| **U5** | **`@napi-rs/canvas` availability in `apps/server`** (used in S4 spike and Node goldens, **unverified** in `apps/server/package.json`). | `imagePrep.ts` import would fail at runtime. | Add `@napi-rs/canvas` to `apps/server/package.json` (already cached/prebuilt on Node 24 Windows); fallback if unwanted: downscale/composite in the browser before uploading only when AI vision is invoked. |
| **U6** | **3–4 s CLI cold-start latency per request** (~5 s wall for a short Haiku rewrite). | Feels sluggish if UI looks frozen. | Show immediate `"Thinking…"` state with cancel button on click; stream tokens as soon as `text_delta` arrives; run deterministic P1.2 OCR first so boxes appear in ~2.7 s while AI runs in parallel. |
| **U7** | **Process pooling** (keeping one long-lived `claude` process across requests) is **unverified** for concurrency and conversation-history reset. | Context leakage between unrelated docs or deadlocks. | Do **not** pool in v1; spawn one fresh isolated process per request (`--no-session-persistence`). |
| **U8** | **Windows orphan child processes** if Fastify is killed abruptly or client disconnects mid-stream. | Background `claude.exe` keeps running and burning quota. | Track active PIDs, destroy pipes + `child.kill()` + `taskkill /PID <pid> /T /F`, hook Fastify `onClose`. |

### Open Decisions for the Candidate

#### Direction Choices (no option pre-marked)

1. **Scope trade-off vs. P1 polish:** After `p0-complete` and P1.1 Version History, should the remaining Sunday hours go to the 6 h Inline AI slice above, or to P1.4–P1.6 (slash menu, outline sidebar, Trupeer visual tokens, P2 Docker)?
2. **Reviewer visibility when `claude` is absent:** Should the README/app include an explicit opt-in demo flag (e.g., `AI_ADAPTER=fake npm start`) so a reviewer without Claude CLI can still click through the inline AI UX with recorded responses, or should `fake` stay strictly test-only?
3. **UX when `claude` is installed but signed out (`not_logged_in`):** Hide AI UI completely (identical to `not_installed`), or show a single muted status item in a settings popover (`"Claude CLI detected — run claude auth login to enable inline AI"`)?
4. **Vision feature priority (if only one fits):** Lead with **hybrid semantic redaction** (strengthens sample 03's PII demo) or **screenshot → numbered steps** (matches Trupeer's core step-by-step guide workflow) or **auto-callouts** ("highlight the Save button")?
5. **Version history integration:** When a user accepts an AI change, should it create a labeled version snapshot (e.g., `kind: 'auto'`, label `"AI: rewrite"` / `"AI: redactions"`), or fold into normal 60 s idle / image-editor-close auto-versions?

#### Reversible Details (recommended option first)

6. **Streaming transport:** Per-request `POST` SSE stream (recommended) vs. multiplexing onto Phase 4's `/api/events`.
7. **Default models:** `haiku` for text edits (`rewrite`, `shorten`, `fix_grammar`, `explain`, `continue`, `alt_and_caption`) and `sonnet` for vision/grounding (`suggest_redactions`, `screenshot_to_steps`, `auto_callout`), overridable via `AI_MODEL_TEXT` and `AI_MODEL_VISION` (recommended) vs. `haiku` everywhere for uniform ~5 s latency.
8. **OCR word source for hybrid grounding:** Reuse the browser's P1.2 `tesseract.js` worker (cached per `imageSha`) and send the compact OCR word table in `POST /api/ai/image` (recommended—avoids duplicate OCR work and keeps Tesseract memory out of Fastify) vs. running a second `tesseract.js` worker inside Fastify.
9. **Privacy default for doc-facing vision prompts:** Composite active `blur` and `crop` before sending to Claude for `screenshot_to_steps`, `describe_screenshot`, and `alt_and_caption` (recommended) vs. sending the unedited original image.
10. **Concurrency cap:** `AI_MAX_CONCURRENT=2`, `AI_MAX_QUEUED=2`, returning `429` beyond that (recommended) vs. `1` serialized process.
11. **Server image downscaling:** `@napi-rs/canvas` server-side downscale to `<= 1568 px` (recommended) vs. browser-side canvas downscale sent in the POST body.

# Review of part B (AI server use case, limiter, fake/none adapters, guarded routes)

Read-only review, nothing run. Scope: `services/ai*.ts`, `adapters/ai-fake.ts`, `ai-none.ts`, `routes/ai.ts`, `routes/ai-guard.ts`, the edits to `app.ts`, `http.ts`, `errors.ts`, `scripts/verify.ts`, and the five part B test files. Spec: `plans/ai-inline-plan.md` sections 2-5, 8, 9.

## Must-fix

### B1. An explicit `AI_ADAPTER` still reaches a real agent under vitest and under `npm run verify`
- `apps/server/src/app.ts:83-90` (`selectAi`), `scripts/verify.ts:78`.
- `selectAi` applies the `NODE_ENV === 'test' || VITEST` guard only to the **unset** case. With `AI_ADAPTER=claude` (or `fake`) in the developer's shell, every `buildApp({...})` that has no injected `ai` (all the non-AI tests, `test/helpers.ts`, `test/e2e/harness.ts:71`, `chaos.proof-suite.ts:120`) constructs `ClaudeCliAdapter`.
- `verify.ts` does `AI_ADAPTER: rest.AI_ADAPTER || 'none'`, so it forwards the inherited value instead of forcing `none`.
- Failure scenario: the plan's own demo recipe is `$env:AI_ADAPTER = 'claude'` (or `'fake'`) in a PowerShell session, which persists. The same session then runs `npm run verify`. The e2e suite loads the real web app, which calls `GET /api/ai/status`, so the real adapter probes: it spawns `claude --version` and `claude auth status`. That breaks "verify never calls a real agent" and "tests default to disabled". The new `ai.e2e-suite.ts:444-452` deletes the variable for its own default test, which shows the author knew the shell leaks in, but the production code does not defend against it.
- Fix: (a) in `verify.ts` use `AI_ADAPTER: 'none'` unconditionally. (b) In `selectAi`, when `NODE_ENV === 'test' || VITEST`, ignore `AI_ADAPTER=claude` (allow only `none`/`fake`, or require an explicit `SNAPDOC_LIVE_AI=1`). (c) Add a test that sets `process.env.AI_ADAPTER = 'claude'` and asserts `buildApp({})` serves status `disabled`.

## Should-fix

### B2. The proof suites that fork `src/index.ts` are protected only by an inherited env var
- `apps/server/test/proof/support.ts:148` (not in the diff).
- `startServer` forks with `NODE_ENV: 'production'` and `...process.env`. The child is kept off the Claude adapter only because `VITEST=true` leaks in from the vitest worker (and `AI_ADAPTER=none` when run via verify). Nothing says so. If the harness ever stops inheriting env, or a caller passes a custom `env`, the forked server defaults to `ClaudeCliAdapter`.
- Fix: add `AI_ADAPTER: 'none'` to that env literal (before `...env`, so a suite can still opt in), same for any other fork/spawn of `index.ts`.

### B3. A throw inside the generator's `finally` skips `release()` and `finish()`
- `apps/server/src/services/ai.ts:190-203`.
- `Promise.resolve(iterator.return()).catch(...)` handles a rejected promise but not a **synchronous** throw from `iterator.return()` (a hand-written async iterator, a getter that throws, a test double). That exception leaves the `finally` before `release()` runs: the slot leaks forever and no log record is written. All current adapters are async generators, so it is latent, but the stated invariant is "the slot is always released".
- Fix: put `release(); finish(status, outChars);` in an inner `finally` (or wrap the closing block in try/finally), and add a test with an iterator whose `return()` throws synchronously.

### B4. Total timeout is not enforced while the consumer is blocked, and the backpressure wait has no deadline
- `services/ai.ts:148` (`clearTimeout(timer)` before every `yield`), `routes/ai.ts:21-33` (`drained`).
- Per-chunk timers are cleared before each `yield` so a slow client is not billed as an idle adapter. Good, but the 60 s total is also cleared, and `drained()` waits for `drain`/`close`/abort only. A client that connects, then stops reading (without closing) while a write is pending holds the limiter slot, and the adapter's child (it is no longer pulled), until the client leaves. Reachability is low because the answer is capped at 24k chars and loopback buffers are large, but the plan says total running timeout is 60 s and the slot is held through the whole write.
- Fix: arm a separate total timer at stream start that is never cleared by the yields (abort `stop` with `timedOut = true` on fire), or race `drained()` against a write deadline.

### B5. Business rule (refresh throttle) lives in the route
- `apps/server/src/routes/ai.ts:44, 53-59`.
- `lastForced` / `minInterval` is policy (plan section 5: "one actual probe per five seconds"), held in a route closure with `deps.clock`. `docs/ARCHITECTURE-REVIEW.md` says routes parse, call a service, map the result. The `AiError('canceled')` to 503/hijack mapping and `active` set are HTTP lifecycle and fine.
- Fix: a small `AiStatusService` (or `refreshStatus(deps)` in `services/ai.ts`) owning the throttle; the route just calls it.

### B6. Test gaps for claims the notes and plan make
- `selectAi` / `envAiConcurrency` / `AI_MODEL` validation have no test (no test file references `AI_ADAPTER`, `AI_MODEL` or `AI_MAX_CONCURRENT`). `ai-routes.test.ts:76` ("does not touch any real agent by default under vitest") only proves the unset case; see B1.
- Backpressure is untested (no test reaches `drained`). A unit test of the write loop with a fake `ServerResponse` whose `write()` returns false would cover it.
- Adapter-throw tests do not assert the slot was freed: `ai-service.test.ts:142-159` and `ai-routes.test.ts:321-329` check events and logs but never `limiter.stats.running === 0`.
- `ai-http.test.ts:192` (shutdown) uses a fake that honours the abort. There is no HTTP-level case with an adapter that ignores it, so the real `app.close()` bound (about `closeWaitMs`, 5 s) is not demonstrated; the unit test only proves the slot frees.

## Nits

- **B7. Shutdown race, `routes/ai.ts:132-134`.** `preClose` aborts the controllers present at that moment. A POST already past Fastify's closing check (body still arriving) registers its controller afterwards and is never aborted, so `app.close()` can wait up to 60 s. Add `let closing = false` set in `preClose`; in the handler, `if (closing) controller.abort()` after `active.add`. Also consider `await port.dispose()` inside `preClose` after aborting, so a child is killed even if an adapter ignores the signal (dispose is idempotent).
- **B8. Client gone before the handler runs, `routes/ai.ts:67-76`.** Listeners are attached after the socket may already be closed, so `close` never fires. The run then holds a queue place for up to 20 s, or takes a slot and is dropped at the first `meta` write. Add `if (res.destroyed || req.raw.destroyed) controller.abort()` right after registering.
- **B9. Log status, `services/ai.ts:172-174`.** `status = 'ok'` is set before `yield result`; if the consumer stops at that yield (client gone) the log still says `ok`. Set it after the yield, or log `canceled` when the write failed.
- **B10. Clock, `services/ai.ts:131, 144`.** `Date.now()` is used for the deadline while `t0`/`ms` use the injected clock. Harmless (timers are real), but pick one.
- **B11. Adapter imports service, `adapters/ai-fake.ts:8`.** The fake imports `parseUserMessage` from `services/ai-prompts.js`. The envelope format is documented on the port (`AiRequest.user`), so the parser belongs in a neutral pure module (or next to `ports.ts`) that both sides import.
- **B12. `validateOutput`, `services/ai-prompts.ts:85-100`.** Inline features accept single-line answers like `# Title`, `- item`, `> quote`, `1. x`; steps accept `> x`, `| a | b |`, `**x**`. Plan section 3 says reject "obvious unsupported structural formatting"; this is left to the client, which is allowed but worth a one-line mention in the client contract. C1 controls (U+0080-U+009F) and U+2028/2029 are not rejected.
- **B13. Dev ergonomics.** `VITE_DEV_PORT = 5173` is hard-coded and `apps/web/vite.config.ts` has no `strictPort`; if 5173 is busy Vite moves to 5174 and every AI call gets 403 with no hint. Set `strictPort: true`.
- **B14. Pre-aborted run.** `runAi` emits `meta` and calls `port.stream()` even if `signal` is already aborted. Part A's adapter and the fake both check the signal first so nothing spawns, but a `if (signal.aborted) return` before the first yield is cheaper.

## Checked and fine

- Pre-hijack ordering: body schema (400), cap (413), availability (503), limiter (429) all happen in `runAi` phase 1 before `reply.hijack()`; errors use the normal `{error,message}` body. `reply.hijack()` itself cannot throw, so no slot is stranded between `runAi` and the `try`.
- Terminal events: exactly one `meta`; every terminal path in `events()` ends with `return`, so no second terminal; abort or consumer stop ends silently; adapter-ends-without-result gives `agent_failed`; timeout/abort ordering is correct (microtask continuation runs before timer callbacks).
- Slot release: `finally` stops the adapter, awaits `iterator.return()` bounded by `closeWaitMs`, then releases; never-iterated runs release through `close()`; limiter `release` is idempotent and hands the slot straight to the next live waiter; aborted waiters leave the queue; timed-out waiters leave.
- Abort sources: `res` `close` (guarded by `writableEnded`), `req.raw` `aborted`, `res` `error`; body completion is not cancellation (proved on a real socket in `ai-http.test.ts:113`).
- Guard: loopback peer from the raw socket (not `req.ip`/XFF), IPv4-mapped IPv6 handled, Host allowlist with anchored regex (userinfo, trailing dot, suffix tricks, `0.0.0.0`, missing Host all refused), port equals the socket's local port or 5173, POST needs `x-snapdoc-ai: 1`, any present Origin must equal `http://<Host>` (`null`, https, other port, other host refused), no CORS headers, OPTIONS not answered, guard runs in `onRequest` so refused bodies are not read.
- Logs: one metadata record per run, fixed keys, no text; stream-loop catch logs only `err.name`; adapter exception messages never reach events or logs (tested).
- Prompts: selection only in the JSON envelope on the user message, system text static and selection-free, caps and models match the plan, envelope round-trips hostile input.
- `validateOutput` matches plan section 3 for size, control chars, fences, 2-10 lines, 1000 chars per line, list markers, headings, markup, no-change token.
- Fake: label and status say demo, `example` provided, only the recorded paragraph (whitespace-normalised) matches, everything else is `demo_unmatched`; `none` never spawns and the service refuses before it is reached.
- Hexagonal: `services/ai*.ts` import no Fastify and no adapter; `app.ts` is the only place adapters are chosen; the one adapter-to-service import is B11.
- Shutdown: Fastify sets `closing` and answers 503 to new requests before running `preClose` (checked in `node_modules/fastify/fastify.js`), so `preClose` abort plus `onClose` dispose is sound apart from B7.

## Verdict

Solid and close to mergeable: fix B1 (a shell `AI_ADAPTER` can make tests and `verify` probe the real CLI) and B3 (slot release must survive a throwing `return()`) first, then B2/B4 and the test gaps in B6; the rest are small.

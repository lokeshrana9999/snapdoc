# Part B notes (server use case, limiter, fake/none adapters, guarded routes)

Append-only working notes.

- Read plan sections, contracts `ai.ts`, `ports.ts`, events route, SSE transport, error style.
- light-my-request (`app.inject`) gives `req.socket.remoteAddress = '127.0.0.1'`, no `localPort` (undefined), default Host `localhost:80`. So the guard allows `localPort` only when defined, plus 5173 (Vite). Route tests send `Host: localhost:5173`; the pure guard function is tested with explicit sockets; real-socket tests use the actual port.
- Part A's `ai-claude-cli.ts` did not exist yet when I started.
- Built: `services/ai-prompts.ts` (PROMPT_VERSION v1, registry, envelope build/parse, validateOutput), `services/ai-limiter.ts`, `services/ai.ts` (`runAi`, two-phase: `await runAi()` throws DomainError before any header; then `run.events` + `run.close()`), `adapters/ai-fake.ts`, `adapters/ai-none.ts`, `routes/ai-guard.ts`, `routes/ai.ts`, app.ts wiring, errors/http codes (busy 429, ai_unavailable 503, forbidden 403), verify.ts `AI_ADAPTER=none` default.
- Guard runs as an `onRequest` hook (not preHandler) so a refused POST body is never read.
- `app.inject` + hijack: light-my-request's null socket has no `setNoDelay`; the route calls `res.socket?.setNoDelay?.(true)`. Earlier the failure was hidden by the catch-all around the stream loop; that catch now logs the error name at debug level.
- Real-socket tests must not use undici `fetch` for abort tests: aborted requests leave idle sockets that keep `app.close()` waiting about 4 s (undici keep-alive). Tests use `http.request` with `agent: false`.
- Timers: a slow consumer (backpressure wait) must not count as an idle adapter, so the idle timer is cleared as soon as a chunk arrives and re-armed before the next `next()`.
- Abort semantics: client gone or shutdown -> stream ends with no terminal frame; abort while queued in phase 1 -> `AiError('canceled')` from `runAi`, the route answers nothing (socket gone) or 503 `ai_unavailable` when it was a shutdown abort.

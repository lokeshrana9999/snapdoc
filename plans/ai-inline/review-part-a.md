# Review of part A (process runner + Claude CLI adapter)

Read-only review. I read the two source files, both test files, the fake CLI and fixtures, the plan sections 2/4/5/8, `ports.ts`, `contracts/ai.ts` and probes P2/P4/P6/P7/P8. I did not run tests or the real `claude`; the POSIX kill path and all real-CLI behaviour are judged by reading only.

Result: no must-fix. The must-hold list is met on every path I traced (shell:false, stdin-only user text, init gate before text, `is_error`-only success, no_credential handling, three timeouts, tree kill, nothing yielded after abort, finally kills then removes scratch, bounded stdout, no stderr content, no email/org/path in status, cache TTLs with shared probe, ANTHROPIC_* stripped). The findings below are should-fix and nits.

## Design question: yield `result` on a valid result line, then kill

Verdict: safe to change, and it should be changed. Conditions:

1. The result line is already fully validated at `ai-claude-cli.ts:262-273` (second result, `is_error === false`, string text, init verified, non-empty, within the cap). Yielding right after that line is no weaker for content integrity than waiting. What is lost: (a) detecting a second `result` line (impossible with one user message and stdin closed; and a result carries only text), (b) the exit-code check (the plan's "clean process completion", section 2 parser rules), (c) "text after result" detection. None of these protect the validated text. Amend the plan sentence, since after a kill the exit code is unobservable.
2. The current hold is also a correctness hazard, not just latency: after a good result the adapter waits `min(idleMs, 5 s)` for stdout to close (line 475, which is effectively process exit) and then up to another 5 s for `proc.exit` (line 495). P8 had result at about 4.4 s and exit at 7.0 s, a 2.6 s margin against a 5 s limit. A slower machine (Defender scan, CPU contention, slow telemetry flush) turns a good, already-paid answer into `timeout` or `agent_failed`. The plan never recorded the real CLI's exit code on success either (P8 notes only the exit time), so "exit code must be 0" is an unverified assumption on the real binary; if it is ever non-zero on a success, every run fails.
3. Implementation: in `consume`, break out of the loop as soon as `parser.hasResult` becomes true (check after `parser.push`), skip the `spawnError`/`exit` waits, and `yield parser.end(...)`. The `finally` in `stream()` already kills the tree and removes the scratch dir. Re-check `signal.aborted` immediately before that yield. Tests that change meaning: `bad-exit-after-result` (becomes success), `second-result` (success; keep a parser-level test for `ClaudeStreamParser` second result), `hang-after-result` (success, and fast). Add a test that the process is killed after the result is yielded and that the consumer receives `result` before `kill()` completes.
4. One unknown to check once before relying on it: what claude does in those 2.6 s. If it is only telemetry/network flush, killing is harmless (and a kill already happens on every cancel and timeout). If it rewrites `~/.claude.json` or the credentials file during teardown, a forced `taskkill /F` mid-write could corrupt the user's sign-in. A cheap compromise that keeps the user-visible latency at zero: yield the result immediately, and have the route end the SSE response on the `result` chunk; in the adapter's `finally`, give the process a bounded natural-exit window (say 3 s) before the tree kill. The cost is that the limiter slot is held a little longer. Decide after a single observation of the CLI's file writes at exit (not run here).

## Should-fix

### S1. `kill()` cannot say whether the tree is gone; the adapter removes the scratch dir regardless
`process-runner.ts:231-259`, `ai-claude-cli.ts:456-460`, `390-427`.
`terminate()` ends after `Promise.race([exit, delay(5 s)])` and resolves `void`. If taskkill fails and the direct-kill fallback also fails (access denied, a stuck process), the child is alive, `kill()` resolves anyway after about 10 s, `removeDir` then fails on Windows (the live child holds the cwd; five retries, about 1.5 s) and is swallowed, and `stream()` ends as if cleanup succeeded. Plan section 4 asks for "release the semaphore after confirmed cleanup ... fail the provider closed if termination cannot be established". Result: a live child plus a leftover scratch dir, with the limiter slot freed.
Fix: make `kill()` resolve `boolean` (true when `exited`), have the adapter set a `broken` flag (or throw `agent_failed`/mark status `probe_failed`) when false, skip the rmdir and register the dir for a later sweep, and let the route hold the slot until then.

### S2. `dispose()` races with scratch creation and probes; text can be yielded after dispose
`ai-claude-cli.ts:433,441-452,398-406,503-506`.
`disposed` is checked only before `await this.makeScratch()`. If `dispose()` runs during the `mkdtemp` await, `killAll()` sees nothing, then the run spawns anyway, streams text and only fails at the end (`interrupted`) or when a timeout/abort hits (up to totalMs). Same in `runProbe` (probe children started after `dispose()` returned). Also `dispose()` does not wait for in-flight `stream()` finally blocks, so a process that exits right after `dispose()` resolves can leave a scratch dir.
Fix: re-check `this.disposed` after `makeScratch()` (throw `interrupted`/skip the probe), track active run promises in a Set and `await` them (bounded) in `dispose()`.

### S3. Result is accepted even if the model stopped for `max_tokens` or `refusal`
`ai-claude-cli.ts:262-273`; the recorded result line carries `stop_reason: "end_turn"` (fixtures/ai/ok.ndjson, also on the assistant message and `message_delta`).
A truncated rewrite or a refusal text returns `is_error: false` and would be offered as a suggestion (the user still reviews it, but "Accept" of a cut-off rewrite replaces the selection).
Fix: if `event.stop_reason` is a string and is not `end_turn` (or `stop_sequence`), throw `bad_output`. Keep it permissive when the field is absent.

### S4. Pipe-linger timer can cut valid output when the consumer is slow
`process-runner.ts:190-201, 106-116, 158, 215`.
After `exit`, stdout is destroyed 1 s later regardless of whether we are the bottleneck. If the consumer stopped reading (queue at 64 lines, stdout paused by us; for example a slow SSE client with backpressure) and the child already exited with unread data in the pipe, the destroy discards it: the stream ends early as a clean EOF and the run fails with `agent_failed` (no result). Fail-closed, but spurious.
Fix: when the timer fires, if the stream is paused by us (`queue.length >= QUEUE_HIGH_WATER / 2`, or `stdout.isPaused()`) re-arm instead of destroying; or reset the timer on each consumer shift.

### S5. `claudeStdin` leaves U+2028 / U+2029 raw inside the one JSON line
`ai-claude-cli.ts:69-72`.
`JSON.stringify` does not escape U+2028/U+2029. If the CLI reads stdin with Node/Bun `readline` (which splits on those two characters as well as `\r`/`\n`), a selection pasted from Word or a web page that contains one of them splits the message mid-string, the CLI sees invalid JSON and the run fails with a confusing `agent_failed`. I could not confirm how the CLI splits (did not run it), but the fix is free and keeps the line valid JSON.
Fix: `.replace(/ /g, '\\u2028').replace(/ /g, '\\u2029')` on the stringified text, plus a test with both characters and `\r`. (The runner correctly splits stdout only on 0x0A.)

### S6. Flaky or weak tests on a loaded machine
- `ai-claude-cli.test.ts:473-479` (`stream-forever`, `totalMs: 500`, then `expect(chunks.length).toBeGreaterThan(0)`): the 500 ms includes node startup of the fake plus stdin handling. On a loaded Windows box (antivirus, parallel vitest files, other agents) startup alone can exceed 500 ms, so the run times out before any chunk and the assertion fails. Use `totalMs` of about 2500 and assert `chunks.length > 0` only after the first chunk is awaited, or assert just `timeout`.
- `process-runner.test.ts:109-115` (stderr): `await proc.exit` then a fixed 50 ms sleep, then `stderrBytes() === 300000`. stderr can still be flowing (300 KB) when stdout closes and `exit` fires. Poll until `stderrBytes()` reaches 300000 (with a deadline) instead of sleeping.
- `ai-claude-cli.test.ts:522-523,545` + `fake-claude.mjs:129`: the test polls `existsSync(pidfile)` and then `JSON.parse(readFileSync(...))`. `writeFileSync` creates then writes, so a poll between the two reads an empty file and `JSON.parse('')` throws. Write to a temp name and `renameSync` in the fake.
- `process-runner.test.ts:81-92` and fake `split-multibyte`: one-byte (or two-byte) writes every tick are not guaranteed to arrive as separate chunks; on a busy loop they coalesce and the test still passes without exercising the split-character path. Acceptable, but know it is a weak guarantee; a deterministic variant would unit-test the splitter with hand-fed chunks (needs the splitter extracted).
- `ai-claude-cli.test.ts:498-516` (cancel mid-stream): the fake emits a line every 10 ms, so almost nothing is buffered when the abort happens. It would still pass if the post-await `signal.aborted` re-check (line 484) were deleted. The P7 hazard is a burst of ~100 buffered lines. Add a fake mode that writes 200 delta lines in one burst after init and assert exactly 2 chunks then `canceled`.
- No runner test for backpressure (pause at 64 queued, resume below 32): a child printing a few thousand lines read by a deliberately slow consumer, asserting all lines arrive in order. The only test that reaches the high-water mark reads one line then kills. A bug there would be a hang. I traced the logic and it looks right, but it is untested.
- No test for the pipe-linger path (parent exits, a grandchild keeps stdout open) or for the line-overflow-then-late-lines ordering. Both are real code paths.

### S7. `providerEnv` is a denylist with a few named gaps
`ai-claude-cli.ts:131-157`.
Covered well: every `ANTHROPIC_*`, every `CLAUDE_CODE_USE_*`, `AWS_BEARER_TOKEN_BEDROCK`, `NODE_OPTIONS`, case-insensitive. Not stripped: `CLAUDE_CODE_OAUTH_TOKEN` (an auth override that bypasses the stored sign-in; subscription-billed, so it will pass the `apiKeySource === "none"` gate, but the plan says to exclude authentication overrides), and any `CLAUDE_CODE_*_FILE_DESCRIPTOR`/`*_API_KEY*` variants. Decide explicitly: either strip `CLAUDE_CODE_OAUTH_TOKEN` and `CLAUDE_CODE_API_KEY*`, or document that OAuth-token env sign-in is supported. Loader-injection variables (`BUN_OPTIONS`, `NODE_PATH`, `LD_PRELOAD`, `DYLD_INSERT_LIBRARIES`) are untouched; the server's own environment is trusted, so this is hardening only. The isolation gate at runtime remains the real protection for API keys.

## Nits

- N1 `ai-claude-cli.ts:309-324` `guarded` never checks `signal.aborted` on entry; an already-aborted signal would never fire the listener. Not reachable today (every call is preceded by a synchronous aborted check and no macrotask can intervene), but one `if (signal.aborted) return reject(...)` makes it robust. Also add a last `signal.aborted` check immediately before `yield parser.end(...)` (line 498).
- N2 `ai-claude-cli.ts:196` `system` events other than `init` are ignored. `hook_started`/`hook_response` events (P1 showed 3 hooks running without isolation) would prove user hooks executed; treating a `system` subtype starting `hook_` as `isolation_failed` is cheap defense in depth. Same for a non-empty `mcp_servers` in init.
- N3 `ai-claude-cli.ts:454` the not_logged_in path clears `cache` but not an in-flight `pending` probe; a probe that started earlier (they take 4 s per P3) can write a stale `ready` for 5 minutes after the clear. Also, `auth status` saying `loggedIn: true` while runs fail `no_credential` (expired token) will flip the chip back to ready on the next probe; unavoidable but worth a line in the UI copy.
- N4 `ai-claude-cli.ts:108` the CLAUDE_BIN extension check is a denylist (`.cmd .bat .ps1`). A trailing dot or space (`claude.cmd.`) passes `extname` and `statSync` on Windows. On win32 prefer an `.exe` allowlist for CLAUDE_BIN. The PATH search only ever builds `claude.exe`, so only the env override is affected.
- N5 `ai-claude-cli.ts:312,322` `timer`/`remaining()` use `Date.now()`; a wall-clock step (manual clock change, VM resume) can fire or stall a timeout. `performance.now()` is monotonic. Notes say the choice is deliberate for the injected-clock tests; those tests only use `now` for the cache, so it is not needed.
- N6 `ai-claude-cli.ts:443` and 399 `spawnBounded` can throw synchronously (EINVAL for NUL in args/env, ERR_INVALID_ARG_VALUE); that escapes `stream()` as a plain `Error`, not an `AiError`. Wrap non-AiError exceptions into `AiError('agent_failed')` at the `stream()` boundary.
- N7 `process-runner.ts:251,258,265-269` the `delay()` timers are not cleared when `exit` wins the race (they are unref'd, so harmless, but each kill leaves a 60 ms and a 5 s timer pending; clear them if you add fake-timer tests).
- N8 `process-runner.ts:190-201,271-275` on Windows, if claude.exe exits by itself while a descendant lives on, `terminate()` skips taskkill (`hasExited()`) and the orphan survives; POSIX signals the group even after leader exit. Probably moot (no tools, no hooks under `--safe-mode`), but note PID-reuse is why Windows cannot safely do the same.
- N9 `ai-claude-cli.ts:517-523` scratch is under `os.tmpdir()`; whether `--safe-mode` also suppresses CLAUDE.md discovery in ancestors of the cwd (for example a `CLAUDE.md` in the user's home folder, an ancestor of `%LOCALAPPDATA%\Temp`) is unverified. Check once against init/behaviour in the live smoke.
- N10 `ai-claude-cli.ts:131-157` / status: `auth status`'s `authMethod`/`apiProvider` are deliberately ignored (notes, line 28), which departs from plan section 5 ("treat unsupported authentication configurations as unavailable"). The per-run isolation check keeps this safe, but a user signed in with a Console API key sees chip "ready" and every run fails `isolation_failed`. Consider `apiProvider !== 'firstParty'` or `authMethod` containing `api` as `not_logged_in`-style guidance, or record the deviation in the plan.
- N11 Live-smoke items the fake cannot prove: real exit code on success (see design section), real behaviour of empty-string argv (`--tools ''`, `--setting-sources ''`) through libuv quoting on Windows (P7 spawned the production argv directly, so likely fine), and the 4 MiB stdout cap against a 24,000-character answer at one delta per few tokens (about 2 MB estimated; fine, but measure).

## Checked and OK (no action)

- `shell:false` everywhere including taskkill; `.cmd/.bat/.ps1` never returned from PATH search; sibling-exe lookup correct per P5.
- No user text in argv (test asserts `echoed.argv` equals `claudeArgv(req)` for hostile text); `req.system` is static; probes use fixed argv.
- Init gate: text before init and success result before init both `isolation_failed`; `tools` must be an empty array; `apiKeySource` must be `"none"`.
- `is_error` only; `no_credential` and text variants map to `not_logged_in` and `stream()` clears the cache; `subtype` never read.
- Timers: first-byte/idle/total all in `consume`; every `guarded` clears its timer and abort listener on both paths; the exit-linger timer is cleared on `close`; no unhandled rejections found (`exit`/`spawnError`/`kill()` never reject; abandoned `iterator.next()` promises are always handled by `guarded`'s `then`).
- No wake-up loss in `lines()` (check-after-register under the same tick); `killed` stops delivery; pending output errors survive `kill()`; buffered lines are dropped on kill.
- Abort: top-of-loop and post-await checks; at most one chunk per line, so nothing is yielded after an abort observed at a yield boundary.
- Early `generator.return()` runs the `finally` (kill, then rmdir) and the test covers it.
- Windows `rm` retry (`maxRetries: 5, retryDelay: 100`, linear backoff, about 1.5 s total) covers the short window where taskkill returns before handles are released.
- Status: only `loggedIn` and a semver regex leave the adapter; cache 5 min (ready, not_installed) / 60 s (others); one shared pending probe; `force` joins a pending probe.
- Stderr: counted, never stored; `AiError` messages are fixed strings (no CLI text, no paths).

Verdict: no must-fix; fix S1-S6 (and S5's one-liner) before merge, and adopt the yield-on-result-then-kill change after one look at what the CLI does during its 2.6 s teardown.

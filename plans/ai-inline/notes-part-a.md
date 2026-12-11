# Part A notes: process runner and Claude CLI adapter

## Findings

- `claude --version` (once): `2.1.336 (Claude Code)`.
- `claude auth status` (once), signed in, exit code 0. Shape with every personal value replaced:

```json
{
  "loggedIn": true,
  "authMethod": "claude.ai",
  "apiProvider": "firstParty",
  "analyticsDisabled": <boolean>,
  "projectsDirectory": "<redacted>",
  "configDirectory": "<redacted>",
  "loginExpiresAt": "<redacted>",
  "consoleProfileSignInOffered": <boolean>,
  "email": "<redacted>",
  "orgId": "<redacted>",
  "orgName": "<redacted>",
  "subscriptionType": "max",
  "storedClaudeAiLogin": <boolean>,
  "planTier": "<redacted>",
  "storedLoginOrganizationUuid": "<redacted>"
}
```

  The adapter reads only `loggedIn` (boolean). It does not check `authMethod`: the per-run `init.apiKeySource === "none"` check is the real guard, and an unknown `authMethod` value (eg token-based sign-in) should not turn into a false "unavailable".

## Decisions

- Coordinator message (P7/P8): a killed `claude.exe` keeps flushing about 100 buffered `text_delta` lines for ~2 s. So (a) the runner drops queued lines and stops delivering the moment `kill()` is called, and (b) the adapter races every `lines.next()` against abort and the timers and re-checks `signal.aborted` after each await, so a cancel or timeout throws immediately and yields nothing more; the process is killed (bounded) in `finally`.
- Runner splits stdout on the byte 0x0A and decodes each complete line as a unit. That is equivalent to a streaming decoder (0x0A never occurs inside a multibyte sequence) and a character split across chunks is intact.
- The adapter holds the `result` line until stdout closed and the process exited with code 0 ("clean process completion"), so a second `result` line or a bad exit still fails the run. After a good `result`, the process gets `min(idleMs, 5 s)` to exit.
- Timeouts and measured `durationMs` use `Date.now()`; the injected `now` is for the status cache only.
- `text_delta` before a verified `init`, or a success `result` before `init`, is `isolation_failed`. An `is_error` result before init is still mapped (signed-out runs).
- Rate limit is mapped only when `api_error` or the result text matches `rate[_ -]?limit`.
- `dispose()` uses the runner's module-level `killAll()`, so it kills every runner child in the process, not only this adapter's. A run killed by `dispose()` without a result ends as `interrupted`.

## Revision after review (review-part-a.md)

- The `result` chunk is yielded as soon as a valid result line arrives after a verified init (abort re-checked right before the yield). The exit code and any later line no longer matter (this replaces the "held back until exit 0" decision above). `finally`: if the answer was delivered, wait up to `exitWindowMs` (default 3 s, option added) for a natural exit, then kill the tree, then remove the scratch dir. Cancel, timeout and error paths still kill at once.
- `result.stop_reason` present and not `end_turn` is `bad_output`.
- `kill()` and `killAll()` resolve boolean (true = confirmed exited). A false result makes the adapter fail closed: status `probe_failed`, runs throw `agent_failed`, scratch dir left alone.
- `dispose()` re-checks `disposed` after the scratch `mkdtemp` await (runs and probes), and awaits in-flight runs and probes (bounded 5 s) after `killAll()`.
- Pipe linger: stdout is not destroyed after exit while our own consumer has it paused for backpressure; the timer re-arms.
- `claudeStdin` escapes U+2028/U+2029. `providerEnv` also strips `CLAUDE_CODE_OAUTH*`, `CLAUDE_CODE_API_KEY*`, `CLAUDE_CODE_AUTH*`, `CLAUDE_CODE_SKIP_*`, `CLAUDE_CODE_SESSION_ACCESS_TOKEN` and `CLAUDE_CODE_*_FILE_DESCRIPTOR` (the CLI help only names `ANTHROPIC_API_KEY`/`apiKeyHelper` explicitly; the rest is by name pattern).
- Also from the review nits: `guarded` rejects at once for an already-aborted signal, a non-AiError from `stream()` (eg a synchronous spawn failure) becomes `agent_failed`, and an `invalidate()` (not_logged_in) also discards a probe that was already running.
- Not done: the `hook_*` system event and non-empty `mcp_servers` checks (N2), the Windows `.exe` allowlist for CLAUDE_BIN (N4), monotonic clock (N5), the `apiProvider` check in status (N10).
- Service note (services/ai.ts, not edited): it yields `result` to the client first, then in `finally` aborts and calls `iterator.return()` with a 5 s `closeWaitMs`. My `finally` takes up to 3 s window plus a kill (about 0.5-1 s on Windows) after a delivered result, so the limiter slot is held about that long after the client already has the answer; this fits inside the 5 s wait. It does not block the client.

## Test runs

Commit `dcaadfa` plus uncommitted work (the files listed in the task, plus other agents' files).

- `npx vitest run test/process-runner.test.ts test/ai-claude-cli.test.ts` (cwd `apps/server`), final run: exit 0, 2 files, 77 tests, 0 failed, 18.0 s wall (machine shared with other agents; 20-21 s on earlier runs, mostly `taskkill` at 0.4-0.6 s per kill). Earlier runs: first runner run had 3 failures (a pending ProcessOutputError was dropped by `kill()`; fixed by keeping queued errors), then green.
- `npx tsc -p apps/server/tsconfig.json --noEmit` (repo root): exit 0, no output.
- Runner gives a child 60 ms to exit by itself before spawning taskkill (a child that just wrote its last line); output delivery is already cut off at that point.
- After the review revision: same command, run twice, both exit 0, 2 files, 86 tests, 0 failed, 18.8 s and 18.6 s; `npx tsc -p apps/server/tsconfig.json --noEmit` exit 0. HEAD `cec186b` plus uncommitted work.
- Not tested here: the POSIX process-group kill path (no POSIX machine); it is written but unexercised.

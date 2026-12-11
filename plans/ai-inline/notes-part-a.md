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

## Test runs

Commit `dcaadfa` plus uncommitted work (the files listed in the task, plus other agents' files).

- `npx vitest run test/process-runner.test.ts test/ai-claude-cli.test.ts` (cwd `apps/server`), final run: exit 0, 2 files, 77 tests, 0 failed, 18.0 s wall (machine shared with other agents; 20-21 s on earlier runs, mostly `taskkill` at 0.4-0.6 s per kill). Earlier runs: first runner run had 3 failures (a pending ProcessOutputError was dropped by `kill()`; fixed by keeping queued errors), then green.
- `npx tsc -p apps/server/tsconfig.json --noEmit` (repo root): exit 0, no output.
- Runner gives a child 60 ms to exit by itself before spawning taskkill (a child that just wrote its last line); output delivery is already cut off at that point.
- Not tested here: the POSIX process-group kill path (no POSIX machine); it is written but unexercised.

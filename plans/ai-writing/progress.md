# Writing with AI progress

## Phase 1

Commit `b14077ed24eabddf3984809cd3b1915c5ca0de81`

| Gate command | Exit code | Tests run | Tests failed | Log |
| --- | ---: | ---: | ---: | --- |
| `npm run typecheck` | 0 | 0 | 0 | `phase1-rerun-typecheck.log` |
| `npm test` | 0 | 2,551 | 0 | `phase1-rerun-test.log` |
| `npm run test:roundtrip` | 0 | 405 | 0 | `phase1-rerun-test-roundtrip.log` |
| `npm run test:server` | 0 | 676 | 0 | `phase1-rerun-test-server.log` |
| `npm run build` | 0 | 0 | 0 | `phase1-rerun-build.log` |
| `npm run test:e2e` | 0 | 27 | 0 | `phase1-rerun-test-e2e.log` |
| `npm run verify` | 0 | 3,993 | 0 | `phase1-rerun-verify.log` and `phase1-verify/` (22 suites) |

Logs are under `apps/server/test/out/ai-writing-gates/`. The counts include repeated test executions across commands. All gates used `AI_ADAPTER=none` with explicit fake adapters in AI tests.

Earlier attempts

- `npm run typecheck` exited 1 twice with zero tests run or failed. The code and tests initially used APIs that the workspaces' TypeScript libraries do not declare. The first failure was printed to the console and the second is in `phase1-typecheck.log`.
- `npm test` exited 1 with 2,550 tests run and one failed. The contract test caught Zod counting astral characters differently from the required UTF-16 units. Explicit UTF-16 length checks fixed it. The log is `phase1-attempt3-test.log`.

### Deviations

- Updated the existing flow prompt version assertion outside the Phase 1 file inventory because the plan requires the shared prompt version to advance to v3. Flow prompt behavior and wire format keep their existing coverage.
- Updated the existing service EOF assertion to expect `interrupted` because section 5 explicitly defines that error for a stream without a terminal event.

### Deferred

None.

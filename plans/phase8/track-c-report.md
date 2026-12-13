# Verdict: **BLOCKED**

Scanned all **187 commits and 1,852 unique blobs** across all available branches and tags. No working API keys, passwords, private keys, or OAuth credentials were identified.

Two issues remain before publication.

- **Two real Codex session IDs** exist in a local-only branch. Neither is present on any advertised remote branch or tag. Keep that branch out of public history.
- **Trupeer assignment materials** need confirmation of public redistribution rights, including the supplied PDF, samples and submission form.

## Findings

| Finding | Kind | Commit(s) | Path | Verdict | Action needed |
|---|---|---|---|---|---|
| Codex session ID | Diagnostic log | `2836534` | `plans/astra/r3/reed.err` | real | Exclude from public history |
| Second Codex session ID | Diagnostic log | `2836534` | `plans/astra/r3/tide.err` | real | Exclude from public history |
| Assignment PDF, supplied samples and submission form | Third-party content | `4e9f4e0`, `bd3c789` | `assignment/`, `plans/phase8/plan.md` | real | Confirm redistribution permission |
| AWS, GitHub, Slack, npm and payment tokens | Redaction tests | `7d91d34`, `b46d5e9` | `apps/server/test/redact*.test.ts` | synthetic | Keep |
| Google API key, JWT, database password, webhook secrets and government IDs | Generated fixtures | `b46d5e9` | `apps/server/test/fixtures/privacy/` | synthetic | Keep |
| OAuth placeholders, session UUIDs and network addresses | Mock CLI and routing tests | `cec186b` | `apps/server/test/fixtures/ai/` | synthetic | Keep |
| SSO credentials, employee details and webhook logs | Sample screenshots | `4e9f4e0` | `assignment/samples/01-*`, `02-*` | synthetic | Keep subject to redistribution permission |
| Billing details, names, emails, tax IDs and ERP keys | Checkout fixtures | `4e9f4e0`, `7d91d34`, `b46d5e9` | `assignment/samples/03-*`, OCR fixtures | synthetic | Same permission check |
| Owner name and email | Git identity | All 187 | Git metadata, `plans/` | personal | Accept as-is |
| Windows username and absolute paths | Machine details | Multiple | `plans/`, `research/trupeer/` | path-only | Accept as-is |
| Founder names and company privacy mailbox | Public research | `2836534`, `92c79e9`, `57f42ef` | `research/trupeer/` | personal | Keep |
| Prototype personas and licensed fonts | Design assets | Multiple | `prototypes/` | ok | Retain font license |
| Demo videos, screenshots and manuals | Intentional binaries | Multiple | `film/out/`, `plans/`, `docs/` | ok | No accidental raw recordings identified |

The largest blob is the intentional **7.3 MB product demo**. No tracked `.env` files or runtime `data/` documents were identified. Image OCR and sampled video inspection have inherent coverage limitations.

**Report:** [plans/phase8/privacy-scan.md](plans/phase8/privacy-scan.md)  
**Commit:** `41b2763` — `Phase 8: privacy scan`

Only the scan file was committed. The working tree is clean. No history was rewritten or pushed.
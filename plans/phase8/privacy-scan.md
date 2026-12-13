# Phase 8 privacy scan

**BLOCKED** for an all-refs publication. Two real Codex session identifiers occur only on the local branch `astra/flow-diagrams-design`. They were absent from the advertised origin heads and tag. Separately, confirm public distribution of the supplied assignment materials before flipping visibility. No working credential was identified.

| finding | kind | commit(s) | path | verdict | action needed |
|---|---|---|---|---|---|
| Codex session and profile, blob 4c0d726 | diagnostic log | 2836534 | `plans/astra/r3/reed.err` | real | Keep this branch and commit out of public history. |
| Different Codex session and profile, blob ff8be6a | diagnostic log | 2836534 | `plans/astra/r3/tide.err` | real | Same exclusion. Neither identifier is established to grant access. |
| Emailed hiring brief, original PDF, three documents, ten images and submission form | third-party material | 4e9f4e0, bd3c789 | `assignment/ASSIGNMENT.md`, `assignment/Markdown Editor Assignment - Trupeer.pdf`, `assignment/samples/**`, `plans/phase8/plan.md` | real | Confirm Trupeer permits public redistribution and sharing the form. The brief requests a repo link but gives no explicit public redistribution terms. If unavailable, exclude supplied content, copies in demos and docs, and form links from publication. |
| AWS, GitHub, Slack, payment and npm token patterns, key blocks, contact and government ID examples | detector tests | 7d91d34, b46d5e9 | `apps/server/test/redact-patterns.test.ts`, `redact-privacy.test.ts` in the same directory | synthetic | Keep. Literal positive and negative matcher inputs with expected detection classes. AWS documentation example and patterned token bodies. |
| Google API key, JWT, webhook and payment secrets, database password, internal host, IP, UUID, bank, tax and contact fields | generated log and checkout | b46d5e9 | `apps/server/test/fixtures/privacy/generate.ts`, `apps/server/test/e2e/privacy.e2e-suite.ts` | synthetic | Keep. Generator explicitly labels fake data and maps it to expected OCR boxes for two constructed screens. |
| API and OAuth placeholders, session and message IDs, email, test addresses and paths | fake CLI and route tests | cec186b | `apps/server/test/fixtures/ai/*`, `apps/server/test/ai-{claude-cli,routes}.test.ts` | synthetic | Keep. Environment filtering tests use dummy inputs, mock streams use sequential zero-padded UUIDs, and route tests exercise network boundaries. |
| Acme SSO token and certificate display, employee example, webhook key, incident contacts, endpoint IDs and delivery logs | supplied mock UI | 4e9f4e0 | `assignment/samples/01-*/images/*`, `assignment/samples/02-*/images/*` | synthetic | Shared illustrated Acme console, sample mappings and scripted runbook events. Subject to distribution check above. |
| Checkout names, emails, address, payment, PAN, tax, IBAN, customer and ERP key fields | supplied billing UI and copies | 4e9f4e0, 7d91d34, d652f70, 6377f49 | `assignment/samples/03-*/`, `apps/server/src/adapters/ocr-fake.ts`, `plans/usability/shots/`, `docs/` | synthetic | Checklist explicitly calls for redaction testing. Sandbox checkout and named fake OCR targets correspond to the illustrated records. Same distribution check. |
| Owner identity and email | author metadata and planning context | all 187 | Git metadata, `plans/` | personal | Accept as-is under the stated owner exception. One author mailbox. GitHub also appears as committer. |
| Windows user, project, worktree and temporary log locations | machine paths | 2836534, 92c79e9, d652f70, 86dfb15, bd3c789 and related revisions | `plans/{ai-writing,docs-neon,perf,phase75,phase8,usability}/`, `plans/phase7-8-progress.md`, `research/trupeer/neon_report.md` | path-only | Accept as-is. Owner profile and local directory layout only. No embedded credentials or log contents in those references. |
| Founder names, public company privacy mailbox and Google search redirect URLs | public research | 2836534, 92c79e9, 57f42ef | `research/trupeer/{neon_notes,neon_report,verified}.md` | personal | Keep public professional references. Opaque strings occur in citation redirects. Prefer direct sources for durability. |
| Prototype personas and example email, bundled Inter fonts | mockups and licensed assets | 14bf8e3, 2836534, 92c79e9 | `prototypes/final/annotate.html`, `prototypes/final-r3/` | ok | Example domain and static UI content. Retain Inter-LICENSE.txt. |
| Rendered product demo, design clips, screenshots and product manuals | intentional binaries | 05d16ae, 14bf8e3, 2836534, 6377f49, d652f70 | `film/out/`, `plans/{astra,usability}/`, `docs/` | ok | No accidental raw recording identified. Apply the sample distribution check to embedded copies. |

## Coverage and limits

Starting HEAD was `2975845`. The non-shallow repository had 28 local branches, 25 remote-tracking refs including the default pointer, and tag `p0-complete`. All 25 advertised origin head/tag objects were present. Commit references above identify introductions or representative revisions, not every descendant.

Reviewed the output of `git log --all -p` by pattern, enumerated `git rev-list --all`, and ran case-insensitive `git grep -IilE` across all 187 revisions. Checked author and committer identities with `git log --all --format='%ae'` and name/committer fields. Scanned 1,852 unique blobs via Git batch reads for credential formats, assignments, long strings, contacts, numeric IDs, paths, URLs, IPs and UUIDs. No tracked .env, runtime data/ documents, real cookie, OAuth code, private key or password identified.

Checked PDF text and author fields, ran local Windows OCR on raster images and sampled video frames at five-second intervals. OCR can miss text and video sampling can miss brief exposures. Synthetic assessments are contextual. No credential was tested against a service.

## Largest blobs

Top twelve by uncompressed bytes from `git rev-list --objects --all` piped to `git cat-file --batch-check`.

| bytes | blob | path |
|---:|---|---|
| 7,300,003 | 7f389cb | film/out/product-use.mp4 |
| 4,688,793 | 2d9614f | plans/astra/r2/motion/folio-plate.webm |
| 4,140,173 | 15d0a98 | plans/astra/r3/motion/flow.webm |
| 3,685,845 | 6bfcdb5 | plans/astra/r2/motion/folio-transit.webm |
| 3,465,863 | 229fbc9 | plans/astra/r3/motion/editor.webm |
| 3,034,834 | 826cdc6 | plans/astra/r2/motion/relay-orbit.webm |
| 2,920,261 | 4ed13a2 | plans/astra/r2/motion/relay-proof.webm |
| 2,631,941 | e8c6d26 | plans/astra/r3/motion/annotate.webm |
| 2,361,677 | 09b69ff | plans/astra/r2/motion/flow.webm |
| 2,107,745 | cfa76ba | plans/astra/r3/motion/tide-1.webm |
| 1,844,361 | 022cf35 | plans/astra/r2/motion/shell.webm |
| 1,769,696 | e04eb6e | plans/astra/r2/motion/manipulate.webm |

**BLOCKED** pending exclusion of the local diagnostic commit from public refs and confirmation of distribution rights for the assignment package and form. No owner identity or local path scrub needed.

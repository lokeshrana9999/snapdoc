Rewrote all four guides and committed them as `ae3e91a`. The working tree is clean.

| Guide | Opens with | Screenshots | PDF |
|---|---|---:|---|
| How snapdoc works | A finished two-step invoice check | 7 | [PDF](docs/pdf/10-how-snapdoc-works.pdf) |
| Architecture | Generate and Export request traces, with two process maps | 0 | [PDF](docs/pdf/11-architecture.pdf) |
| Major technical decisions | AI review, deterministic PDFs and local Markdown | 0 | [PDF](docs/pdf/12-technical-decisions.pdf) |
| Code overview | A ten-minute prompt change using recorded replies | 0 | [PDF](docs/pdf/13-code-overview.pdf) |

Regenerated and inspected all seven annotated screenshots and four [in-app previews](docs/pdf/in-app/). Titles stayed unchanged.

**All gates passed.**

| Gate | Result |
|---|---|
| Typecheck | Pass |
| Unit tests | 2,595 passed |
| Build | Pass |
| Product docs | 9 passed |
| Verify | 22 suites, 4,118 test passes |

The initial unit run failed three tests because of the global fake-adapter setting. The rerun passed with AI disabled by default. No tests or budgets were weakened, and no real AI was called.

All runs are recorded in [progress.md](plans/ai-writing/progress.md).
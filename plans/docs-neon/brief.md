# Neon brief: rewrite snapdoc's four product docs

snapdoc is a markdown-and-screenshot editor for writing step-by-step guides, with PDF export. It documents itself in four docs, which are seeded into the app as normal documents:

| folder | reader |
|---|---|
| `docs/product/10-how-snapdoc-works/` | a process-doc writer using snapdoc for the first time |
| `docs/product/11-architecture/` | an engineer evaluating the code |
| `docs/product/12-technical-decisions/` | a reviewer judging the trade-offs |
| `docs/product/13-code-overview/` | a contributor making their first change |

The owner wants them **rewritten to be more intuitive**. The current versions came from an earlier rewrite that is still not easy enough to follow. You're working in a git worktree on branch `claude/docs-neon`, with dependencies installed.

## step 1: use the app before you write

1. Build and run the app on a spare port with recorded AI, using a throwaway data folder, eg in PowerShell:

   ```
   npm run build; $env:PORT='3200'; $env:AI_ADAPTER='fake'; $env:DATA_DIR="$env:LOCALAPPDATA\Temp\sd-docs-data"; npm start -w @snapdoc/server
   ```

   Check `package.json` for the right start command.
2. Use it in a browser (Playwright is installed) as a new user would:
   - create a guide and write with AI;
   - add, annotate and redact a screenshot;
   - draw a process map;
   - check History, export a PDF, and delete and restore a guide.
3. Read the current four docs as their reader would. Write down where you got lost, what's in the wrong order, what's missing (eg creating and deleting guides, and turning on the AI demo, which were added recently), and what's wrong compared with the app.

Save these notes to `plans/docs-neon/notes.md` as you go.

## step 2: rewrite

Rewrite all four docs from your notes. Principles:

- **Task first, show before you explain.** Each section starts with what the reader wants to do, then the steps, then one screenshot with numbered callouts, then one line on what happened.
- **10, how snapdoc works.** Open with the finished result the reader will make. Then go from a blank guide to an exported PDF in the order a person really works, then a short "Fix it" section for the common hiccups (AI unavailable, a draft closed, a guide deleted by mistake). Keyboard shortcuts go in a table at the end. No internals.
- **11, architecture.** Lead with two traces, each as a `snapdoc-flow` map: "What happens when I click Generate?" and "What happens when I press Export?". Explain ports and adapters through those two examples. Keep the package table short.
- **12, technical decisions.** Each decision follows the same format: the problem in one line, the options, the choice, why, and the cost accepted. The most important decisions go first.
- **13, code overview.** Open with "Your first change in 10 minutes", which must really work. Then the folder map, then one port and one adapter quoted from real files with their paths, and a configuration table.
- **Style.** Short sentences in plain words, with no marketing language. Every claim must match the current code and app, so check it. Code excerpts are quoted, never invented.

## step 3: screenshots, PDFs, gate

- Update `apps/server/test/e2e/product-shots.e2e-suite.ts` and each doc's `edits/*.json` callouts so the screenshots match the new text. Look at every screenshot before you keep it.
- Regenerate the PDFs and in-app previews in `docs/pdf/` the same way the last docs change did; `plans/usability/progress.md` shows `$env:SNAPDOC_WRITE_DOC_PDFS="1"; npm run test:product-docs`. Update the README docs table if any titles change.
- Gate: `npm run typecheck`, `npm test`, `npm run build`, `npm run test:product-docs`, `npm run verify`.
  - Record each run in `plans/docs-neon/progress.md`: command, exit code, passed, failed, commit, log path.
  - If a gate fails, fix the cause; never weaken a test.
- Commit as `Docs: <summary>`.

## rules

- Only recorded or fake AI; never the real Claude CLI.
- No `git push`, `reset --hard`, force or `checkout .`.
- Don't touch the repo's `data/` folder.
- Stop the app you started when you're done.
- If something blocks you after three attempts, write `BLOCKED: <reason>` in `progress.md` and continue with the rest.

## final reply

Give:
- for each doc: what it opens with, and how many screenshots it has;
- the 5 biggest problems you found in the old docs, and how the new ones fix them;
- the PDF paths;
- the gate table.

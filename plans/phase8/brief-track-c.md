# Astra brief: Track C, a privacy scan before the repo goes public

The repo `lokeshrana9999/snapdoc` is about to be made **public**. Check that nothing in its **entire git history** (all branches and tags, every commit, not just the current tree) should not be public. You're in a worktree of the repo, on branch `claude/p8-scan`.

## what to look for

1. **Secrets:** API keys, tokens, private keys, passwords, `.env` files, cookies, session ids, OAuth codes.
   - Tell real secrets from **synthetic test fixtures**. The redaction feature has deliberate fake secrets in tests and sample images, eg `AKIAIOSFODNN7EXAMPLE` or `api_key=AIza...` in log fixtures. Confirm each one is synthetic, from context.
2. **Personal data:** email addresses, phone numbers, home addresses, real names other than the repo owner's own git author identity, and government ids.
3. **Machine details:** absolute local paths (eg `C:\Users\<name>\...`), hostnames, internal URLs, and account or workspace ids for any service.
4. **Content that shouldn't ship:** large accidental binaries, `data/` documents, raw recordings, logs with real data, and copies of third-party proprietary files.

## method

- Use `git log --all -p`, `git rev-list --all`, and `git grep` over the revisions, plus pattern searches.
  - List the largest blobs (`git rev-list --objects --all` with `git cat-file --batch-check`).
  - Check the commit author emails (`git log --all --format='%ae'`).
- **Never print a secret's full value in your output or file.** Show at most its first 4 characters, plus the commit and path.

## output

Write `plans/phase8/privacy-scan.md` as you go. It has a table with these columns:
- finding
- kind
- commit(s)
- path
- verdict: `real` / `synthetic` / `personal` / `path-only` / `ok`
- action needed

At the end give a summary verdict: **SAFE TO PUBLISH**, or **BLOCKED** with the exact items. For local absolute paths and the owner's own name and email in plans, say whether they're acceptable as they are (the owner chose to keep `plans/` public) or need scrubbing.

Don't rewrite history, edit any other file, or push. Commit only the scan file, as `Phase 8: privacy scan`.

## final reply

The verdict and the table.

# Neon brief: README fixes from the stranger test

A blind tester cloned the public repo and followed only the README. They passed: clone to PDF in 2 min 32 s. Their full log is `plans/phase8/stranger-test.md`. Fix these README gaps:

- **L17:** say install takes about 75 s and that the npm script warnings are harmless, if the log shows that.
- **L26:** move the Chromium setup step before the start step, and say what line shows the server is ready.
- **L32:** document `PORT` and `DATA_DIR`, and how to download a PDF in the app.
- **L79:** say how to leave the sample checklist before using AI.
- **L104:** give copy-paste quick-check commands, with measured runtimes from the log.

Leave the `[CP3]` placeholder (the video comes later). Check every command you add against `package.json` and the log. Keep the README tight.

Run `npm run test:product-docs`, and record the command, exit code and counts in `plans/phase8/progress-readme.md`. Commit as "Phase 8: README fixes from stranger test", including `stranger-test.md`. No push and no destructive git. Final reply: what changed, per item, and the test result.

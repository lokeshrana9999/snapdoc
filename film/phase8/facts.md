# Source register

- Local Markdown guide, invoice title, numbered credit check and invoice diagram come from apps/server/test/e2e/product-shots.e2e-suite.ts (GUIDE, finishedGuide). The billing image is assignment/samples/03-checkout-visual-audit/images/billing-redaction-screen.png.
- Writing and process maps share AiPort. OCR uses its own port. See apps/server/src/ports.ts and apps/server/src/app.ts for wiring and adapter defaults.
- The sign-in prompt comes from packages/contracts/src/ai.ts. Recorded Verify access, DEMO_EXAMPLE, five steps, pilot decision and support branch come from apps/server/src/adapters/ai-fake.ts. No live inference in this capture.
- Generate, Change map and Accept are implemented in apps/web/src/editor/flow/FlowInsert.tsx, apps/web/src/editor/FlowView.tsx and apps/web/src/editor/flow/FlowReview.tsx. The snapdoc-flow fence is exercised by apps/server/test/e2e/product-shots.e2e-suite.ts.
- Local English OCR uses apps/server/src/adapters/ocr-tesseract.ts. Box suggestions are pattern matches that can miss text (apps/server/src/services/redact/patterns.ts).
- Sample 03 billing is 2560 × 1440. Mask all, numbered steps, crop reset after reload, export snapshot, flattened screenshot, bookmarks, page totals and restore with Undo are exercised in apps/server/test/e2e/demo.e2e-suite.ts.
- Annotation tool example in packages/annotate/src/tools/step.ts. One-file extension test in packages/annotate/test/extend.test.ts.
- Repo address and end card copy come from plans/phase8/plan.md. Root package.json defines start and verify. Suite rows and outcomes come from scripts/verify.ts and this run’s table.
- Accept and one undo are covered by apps/server/test/e2e/ai-writing.e2e-suite.ts and takes/write/marks.json. The selection menu and card are visible at menu and steps in takes/write/take.webm. The saved six-node graph is takes/maps/map.md.
- Five candidates, including IBAN, Tax ID and Key or secret, are visible in takes/redact-2/states/suggestions.txt. PAN and ERP Webhook Key are the field labels in the sample image. OCR does not verify identity or guarantee coverage. Sample values are synthetic. Use only the privacy copy for the scan.
- The invoice PDF has one page (takes/export/states/done.txt). The old heading, bookmark, masks, map and footer are visible at PDF and footer in takes/export/take.webm. Vector diagram checks live in apps/server/test/pdf/flow.pdf-suite.ts. The PDF.js viewer is capture tooling from film/record-product-use.ts.
- The separate 3840 × 2160 source is assignment/samples/02-webhook-delivery-runbook/images/delivery-logs-4k.png (PNG dimensions). The mock HTTP failures and metrics are part of the sample, unrelated to snapdoc performance.
- Adding a tool takes one definition file **and one registry line** (packages/annotate/test/extend.test.ts). Do not shorten this to a single edit.
- Capture entry point, test prompts, local URLs and fixture preparation are in film/phase8/capture.mjs. See apps/server/src/index.ts for PORT and DATA_DIR. Never display server logs, environment values, local paths or unprotected sample fields.
- The 28.2-minute run passed 21 of 22 suites. Load failed (takes/proof/verify-table.md, suite rows). Its save p95 was 435.5 ms against a limit under 100 ms (verify-logs/load.log and apps/server/test/proof/load.proof-suite.ts). The standalone retry passed (takes/proof/retry.txt). The table recording reports these separately.
- Map movement is covered by apps/server/test/e2e/flow-editor.e2e-suite.ts. The recording shows an editable map and a new branch, without a drag demonstration.

# PASS | Clone to inspected PDF in 2m 31.92s

Install took 76.52s (50.4%). Playwright Chromium was already installed. The timer includes command dispatch, reading docs, startup, retries, download and text extraction. The start marker preceded the standalone clone command by a few seconds. Browser tooling was prepared separately beforehand.

Sample 01 exported to [sample.pdf](sample.pdf). pdftotext recovered 4,082 characters over four nonempty pages. [Extracted text](sample.txt) includes headings and body text. The recorded AI suggestion inserted Verify access, Open Settings and Select Sign in. One undo restored the complete editor HTML captured before opening Write with AI.

## Timeline | 14 December 2026 IST

- 01:04:52.355 Created isolated folder. Preparing Playwright browser harness outside clone. System pdftotext available.
- 01:05:28.116 Harness ready, 3300 free. Combined setup and clone command blocked before execution. Retrying separately.
- 01:05:28.147 START anonymous GitHub clone
- 01:05:43.474 Clone OK b4b6d4a. Reading README
- 01:05:49.041 Node v24.19.0 npm 11.17.0. npm install started
- 01:06:02.815 Checking linked AGENTS for overrides
- 01:06:21.978 Waiting for npm install. Corrected reversed Select-String arguments in harness.
- 01:06:50.961 Playwright reports Chromium executable already present. Skipped conditional download.
- 01:07:05.574 install exit 0 in 76.5182814s
- 01:07:05.651 npm start PORT=3300 DATA_DIR=C:\Users\lokes\AppData\Local\Temp\sd-stranger\data AI_ADAPTER=none
- 01:07:05.717 Started npm PID 8620
- 01:07:13.339 net::ERR_CONNECTION_REFUSED http://127.0.0.1:3300/
- 01:07:13.434 page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:3300/

- 01:07:21.043 net::ERR_CONNECTION_REFUSED http://127.0.0.1:3300/
- 01:07:21.082 page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:3300/

- 01:07:28.398 Opened http://127.0.0.1:3300/#/doc/01-sso-onboarding-guide
- 01:07:34.585 Opened http://127.0.0.1:3300/#/doc/01-sso-onboarding-guide
- 01:07:34.888 Clicked Export
- 01:07:46.914 Opened http://127.0.0.1:3300/#/doc/01-sso-onboarding-guide
- 01:07:47.147 Export retry
- 01:07:56.789 Opened http://127.0.0.1:3300/#/doc/01-sso-onboarding-guide
- 01:07:57.037 Clicked Export
- 01:07:58.848 Ready. Clicking Download link
- 01:07:59.273 Downloaded Setting Up SAML 2.0 SSO & Role Permissions.pdf
- 01:08:00.098 STOP 00:02:31.9196498. 4 pages with extractable text. 4082 characters. snapdoc Setting Up SAML 2.0 SSO & Role Permissions Owner Local workspace Version r1 · 289
- 01:08:09.676 PASS 2m 31.92s including 76.52s (50.4%) installing, tool dispatch and retries. First attempt looked for a button. Second showed two ready exports and a Download link. Third downloaded sample.pdf.
- 01:08:09.740 Stopping own npm tree 8620
- 01:08:10.235 taskkill exit 0
- 01:08:10.293 npm start PORT=3300 DATA_DIR=C:\Users\lokes\AppData\Local\Temp\sd-stranger\data AI_ADAPTER=fake
- 01:08:10.366 Started npm PID 40020
- 01:08:19.485 net::ERR_CONNECTION_REFUSED http://127.0.0.1:3300/
- 01:08:19.530 page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:3300/

- 01:08:25.135 GET :3300/api/health {"ok":true,"uptimeS":6.8183924,"docs":7,"queue":{"queued":0,"running":0,"concurrency":3,"maxQueued":200},"eventLoopLagMs":{"p50":15.53,"p99":18.55,"max":162.53},"eventLoopLagSinceMarkMs":{"p50":15.53,"p99":18.53,"max":162.53},"browser":{"state":"up","launches":1,"pid":41532},"memoryRssMb":292}
- 01:08:25.234 GET :3300/api/ai/status {"available":true,"reason":"demo","provider":"fake","label":"AI demo (recorded examples)","example":"Open Settings and select Security. Enable single sign-on, enter the identity provider URL, and save your changes. Test the connection before inviting your team."}
- 01:08:28.190 Opened http://127.0.0.1:3300/#/doc/01-sso-onboarding-guide
- 01:08:36.247 locator.click: Timeout 8000ms exceeded.

- 01:08:40.791 Opened http://127.0.0.1:3300/#/doc/01-sso-onboarding-guide
- 01:08:49.696 Opened http://127.0.0.1:3300/#/doc/01-sso-onboarding-guide
- 01:08:50.356 Copied prompt Draft a sign-in check
- 01:08:51.540 Ctrl+J and paste on empty line
- 01:08:59.547 locator.click: Timeout 8000ms exceeded.

- 01:09:07.175 Opened http://127.0.0.1:3300/#/doc/01-sso-onboarding-guide
- 01:09:07.875 Copied prompt Draft a sign-in check
- 01:09:09.048 Ctrl+J and paste on empty line
- 01:09:14.412 Visible AI demo has accessible name AI status. Sample ends in a list. Ctrl+J there left paste in list twice. Exiting list with another Enter.
- 01:09:16.878 Opened http://127.0.0.1:3300/#/doc/01-sso-onboarding-guide
- 01:09:17.458 Copied prompt Draft a sign-in check
- 01:09:18.613 Ctrl+J and paste on empty line
- 01:09:18.721 Generate clicked
- 01:09:28.477 locator.click: Timeout 8000ms exceeded.

- 01:09:35.928 Opened http://127.0.0.1:3300/#/doc/01-sso-onboarding-guide
- 01:09:37.264 Copied prompt Draft a sign-in check
- 01:09:38.456 Ctrl+J and paste on empty line
- 01:09:38.773 Generate clicked
- 01:09:40.947 Accepted. HTML changed=true tail eminder 30 days ahead of the X.509 certificate expiration date to perform a zero-downtime dual-cert rollover. Draft a sign-in check Verify access Open Settings. Select Sign in.
- 01:09:41.874 One Ctrl+Z restored exact pre-generation HTML=true
- 01:09:59.910 First Generate timed out waiting for Accept. Repeat from plain paragraph succeeded. Combined test wrapper blocked before execution.
- 01:10:00.163 GET :3300/api/health {"ok":true,"uptimeS":101.8523773,"docs":7,"queue":{"queued":0,"running":0,"concurrency":3,"maxQueued":200},"eventLoopLagMs":{"p50":15.62,"p99":18.83,"max":62.85},"eventLoopLagSinceMarkMs":{"p50":15.61,"p99":18.83,"max":162.53},"browser":{"state":"up","launches":1,"pid":41532},"memoryRssMb":209}
- 01:10:00.168 GET :3300/api/ai/status {"available":true,"reason":"demo","provider":"fake","label":"AI demo (recorded examples)","example":"Open Settings and select Security. Enable single sign-on, enter the identity provider URL, and save your changes. Test the connection before inviting your team."}
- 01:10:00.242 Stopping own npm tree 40020
- 01:10:00.696 taskkill exit 0
- 01:10:07.273 npm test started (AI none, isolated testdata)
- 01:11:34.650 npm test exit 0 after 87.33s
- 01:11:34.656 npm run test:load started (AI none, isolated testdata)
- 01:12:09.166 npm run test:load exit 0 after 34.44s
- 01:12:09.169 npm run typecheck started (AI none, isolated testdata)
- 01:12:30.809 npm run typecheck exit 0 after 21.6s
- 01:12:30.813 npm run build started (AI none, isolated testdata)
- 01:12:37.636 npm run build exit 0 after 6.79s
- 01:12:37.638 npm run test:roundtrip started (AI none, isolated testdata)
- 01:12:51.996 npm run test:roundtrip exit 0 after 14.33s
- 01:12:51.998 npm run test:flow started (AI none, isolated testdata)
- 01:13:00.194 npm run test:flow exit 0 after 8.18s
- 01:13:00.196 npm run test:compositor started (AI none, isolated testdata)
- 01:13:09.561 npm run test:compositor exit 0 after 9.33s
- 01:13:09.563 npm run test:parity started (AI none, isolated testdata)
- 01:13:17.566 npm run test:parity exit 0 after 7.98s
- 01:13:17.569 npm run test:extend started (AI none, isolated testdata)
- 01:13:21.533 npm run test:extend exit 0 after 3.93s
- 01:13:21.535 npm run test:product-docs started (AI none, isolated testdata)
- 01:13:53.537 npm run test:product-docs exit 0 after 31.98s
- 01:13:54.586 npm run test:redact started (local OCR, AI none)
- 01:14:15.534 npm run test:redact exit 0 after 20.92s
- 01:14:23.473 Cleanup check found 0 listeners on 3300, 0 Node or Chromium processes referencing this workspace and 0 git status entries.

## Documentation fixes

**README.md L7** 

    **2-minute demo video:** [CP3]  

Replace the CP3 placeholder with a working video link or remove the promise.

**README.md L17** 

    npm install; npm start

Separate install and start. Check the install exit code in PowerShell before starting. Budget about 77 seconds for install on this machine. npm 11.17 warned about unreviewed install scripts for better-sqlite3, esbuild and tesseract.js. Document expected warnings and how to review them. No approval was needed here.

**README.md L26** 

    Open `http://127.0.0.1:3000`. If Playwright's Chromium binary is not installed yet on your machine, install it once so PDF exports and browser tests work:

Put the conditional Chromium setup between install and start, or specify a second terminal. Wait for “Server listening” before opening the printed URL. Two early visits failed during initial startup and one during restart. The first successful visit was 23 seconds after launch.

**README.md L32** 

    On first boot, snapdoc seeds the three assignment samples (`assignment/samples/`) and four self-documented product guides (`docs/product/`) into `data/` (gitignored). Documents live as plain Markdown files under `data/docs/`, with edit layers, version manifests, and export jobs in SQLite (`data/app.db`). Delete `data/` to start fresh.

Show $env:PORT = "3300" and $env:DATA_DIR = "$PWD\..\data" before npm start, using a new, empty folder. AGENTS.md L46–47 has these options. Use the selected port throughout, including the status URLs. Add a first export walkthrough. Open sample 01, click Export PDF, wait for Ready in PDF exports, then click the Download link. There is no automatic download.

**README.md L79** 

    1. **Write at the cursor:** click the top-bar **AI demo** chip and press **Copy writing prompt**. On an empty paragraph, open `/ai` (or press `Ctrl+J`), paste `Draft a sign-in check`, and press **Generate**. Review the card, press **Accept**, and press `Ctrl+Z` to undo in one step.

For sample 01, press Ctrl+End then Enter twice to leave the final checklist and create a plain paragraph. Confirm the writing prompt opens before pasting. In a list item the prompt landed in the document. Wait for Ready to review before Accept.

**README.md L104** 

    ## Prove it

Add a short command list with estimated times. Distinguish standalone commands from suite IDs and link to the AGENTS.md test table. Keep the full verification run separate.

## Checks and diagnostics

All 11 standalone short commands passed. npm test matched L110 exactly (2,600 tests, 124 files). The 87.33s unit and 34.44s load runs exceeded the reference 72s and 27s on L127 and L132. Label these as example timings. The load command printed a passing result without the detailed performance breakdown. Skipped full verify by request, e2e (321s) and determinism (127s) by budget. Suite names alone were not treated as standalone commands.

The only browser network errors were three pre-listen connection refusals. No page exceptions, HTTP failures or browser console errors observed after startup. The locator timeouts in the timeline are harness observations. The first Accept timeout did not reproduce. The temporary copy of sample 01 retains setup edits from the list retries. Undo was measured against the state immediately before successful generation.

Vite warned about chunks over 500 kB and plugin timings on build. Product guide and OCR checks warned about extensionless config imports under a future native loader. PowerShell displayed stderr as NativeCommandError even on successful exits. Raw logs sit beside this report.

All new Chrome processes remaining at cleanup belonged to pre-existing Chrome PID 20124. New Node processes were unrelated to the test workspace or test runners. No test server or Chromium remained. Git status was clean. No real AI or port 3000 was used.
- 01:14:47.007 Report complete. Checked test output, warnings and remaining process parentage.

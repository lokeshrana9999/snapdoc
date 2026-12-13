/**
 * `npm run verify`: runs every proof suite as a child process, logs each to verify-logs/, then prints
 * one table mapping each line of the brief to the suites that prove it. A line passes only when all
 * of its suites passed.
 *
 *   npm run verify                         everything
 *   npm run verify -- --only=load,chaos    just these suites
 *   npm run verify -- --skip=e2e,pdf       everything except these
 *
 * Exit code is non-zero when any suite that ran failed.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const LOG_DIR = path.join(ROOT, 'verify-logs');
const SUITE_TIMEOUT_MS = 20 * 60_000;

interface Suite {
  id: string;
  /** Shell command; `&&` chains run in order and stop at the first failure. */
  command: string;
  what: string;
}

/** Cheapest first, the long real-browser suites last. */
const SUITES: Suite[] = [
  { id: 'roundtrip', command: 'npm run test:roundtrip', what: 'markdown <-> editor round trip' },
  { id: 'flow', command: 'npm run test:flow', what: 'flow model, layout, scene and snapdoc-flow block' },
  { id: 'compositor', command: 'npm run test:compositor', what: 'image compositor goldens' },
  { id: 'parity', command: 'npm run test:parity', what: 'editor vs compositor parity' },
  { id: 'extend', command: 'npm run test:extend -w @snapdoc/annotate', what: 'new tool = one file + one index line' },
  { id: 'unit', command: 'npm test', what: 'unit and API tests' },
  { id: 'pdf', command: 'npm run test:pdf', what: 'PDF structure on the samples' },
  { id: 'pagination', command: 'npm run test:pagination', what: 'pagination torture' },
  { id: 'flow-pdf', command: 'npm run test:flow-pdf', what: 'process maps print as unclipped vector SVG' },
  { id: 'determinism', command: 'npm run test:determinism', what: 'identical exports' },
  { id: 'load', command: 'npm run test:load', what: '20 exports under editing load' },
  { id: 'chaos', command: 'npm run test:chaos', what: 'kill Chromium, kill server, timeout' },
  { id: 'e2e', command: 'npm run build && npm run test:e2e', what: 'browser end to end' },
  { id: 'history', command: 'npm run build && npm run test:history', what: 'restore text + blur, then Undo (browser)' },
  { id: 'redact', command: 'npm run build && npm run test:redact -w @snapdoc/server', what: 'Suggest redactions 3/3 on sample 03, real OCR (browser)' },
  { id: 'flow-editor', command: 'npm run build && npm run test:flow-editor', what: 'process map acceptance story, both motion preferences (browser)' },
  { id: 'motion', command: 'npm run build && npm run test:motion', what: 'Trace motion, reduced motion, keyboard, 1440/390 layout and 60 Hz frame times (browser)' },
  { id: 'paper', command: 'npm run test:paper', what: 'export metadata snapshot, footer and bookmark destinations on the three samples' },
  { id: 'product-docs', command: 'npm run build && npm run test:product-docs', what: 'the in-product docs round-trip, seed into the list, open in the editor without errors, and export to PDFs that meet the print rules' },
  { id: 'maintenance', command: 'npm run build && npm run test:maintenance', what: 'screenshot swap keeps marks; opaque privacy masks flatten (browser)' },
  { id: 'demo', command: 'npm run build && npm run test:demo', what: 'the section 9 demo script end to end (browser)' },
  { id: 'perf', command: 'npm run build && npm run test:perf:budgets', what: 'perf budgets: no Shell/Editor render or list GET per save, no outline remount or heading walk while typing and moving the caret, keystroke and pan frame limits, outline thumbnails are the redacted composite (browser)' },
];

/** Every requirement line of the brief and the suites that prove it. */
const BRIEF: { line: string; suites: string[] }[] = [
  { line: 'Markdown: single-surface editor, formatting appears as you type', suites: ['e2e', 'roundtrip'] },
  { line: 'Markdown: headings, lists, links, quotes, inline and fenced code, tables', suites: ['roundtrip', 'e2e'] },
  { line: 'Markdown: insert images at the cursor by upload, drag or paste', suites: ['unit', 'e2e'] },
  { line: 'Markdown: persisted as markdown in the backend; reload never loses work', suites: ['unit', 'e2e'] },
  { line: 'Screenshots: click an image and edit it in place', suites: ['e2e', 'parity'] },
  { line: 'Screenshots: shapes, text, blur, crop with undo/redo', suites: ['compositor', 'unit'] },
  { line: 'Screenshots: non-destructive; annotations movable, crops resettable on reopen', suites: ['unit', 'compositor'] },
  { line: 'PDF: no screenshot split across pages; no orphaned heading', suites: ['pdf', 'pagination'] },
  { line: 'PDF: screenshots stay sharp, including large hi-res ones', suites: ['pdf'] },
  { line: 'PDF: text is selectable and copyable', suites: ['pdf'] },
  { line: 'PDF: annotations and crops in exactly the editor position', suites: ['parity', 'pdf'] },
  { line: 'PDF: repeated exports are identical', suites: ['determinism'] },
  { line: 'PDF: export is async (trigger, keep editing, download when ready)', suites: ['unit', 'e2e', 'chaos'] },
  { line: 'PDF: 10+ concurrent exports complete cleanly without degrading the editor', suites: ['load', 'chaos'] },
  { line: 'Samples: the three provided documents open and export cleanly', suites: ['pdf', 'pagination', 'determinism'] },
  { line: 'Bonus: local version history, inspect and revert (text and images)', suites: ['unit', 'history'] },
  { line: 'Writing with AI: drafts at the caret, full summaries and explicit selection edits with checked review and streaming budgets (fake adapter)', suites: ['unit', 'e2e', 'perf'] },
  { line: 'Bonus: smart redaction suggests blur boxes (local OCR; 3/3 targets on sample 03)', suites: ['unit', 'redact'] },
  { line: 'Bonus: step numbers, spotlight, style presets, hotkeys V R O A T B C N S', suites: ['compositor', 'parity', 'redact'] },
  { line: 'Phase 7.5: process maps persist as snapdoc-flow markdown and print as vector SVG', suites: ['flow', 'flow-pdf', 'roundtrip'] },
  { line: 'Phase 7.5: edit a process map by hand, from steps or with AI review (fake); undo, save and reopen', suites: ['flow', 'flow-editor', 'unit'] },
  { line: 'Extensible: a new annotation tool is one file plus one index line', suites: ['extend', 'parity'] },
  { line: 'Craft: slash menu, outline, PDF bookmarks and "Page X of Y"; the demo script runs end to end', suites: ['unit', 'pdf', 'demo'] },
  { line: 'Phase 7.5: swap a screenshot and keep its marks; opaque privacy masks; frozen export metadata and bookmarks', suites: ['maintenance', 'paper', 'unit'] },
  { line: 'Responsive: typing, saving, caret moves and the slash menu do no render or scan they do not need; budgets fail CI on a regression', suites: ['perf'] },
  { line: 'snapdoc documents itself: product tour, architecture, decisions and code overview ship as seeded docs', suites: ['product-docs'] },
  { line: 'Phase 7.5: Trace design across the app; reduced motion, keyboard-only, 1440/390 layout and 60 Hz frame times', suites: ['motion', 'e2e', 'flow-editor'] },
];

type Outcome = 'PASS' | 'FAIL' | 'SKIP';
interface Result { suite: Suite; outcome: Outcome; seconds: number; log: string }

function listArg(name: string): string[] | undefined {
  const raw = process.argv.slice(2).find((arg) => arg.startsWith(`--${name}=`));
  return raw?.slice(name.length + 3).split(',').map((s) => s.trim()).filter(Boolean);
}

function killTree(pid: number): void {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  else try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ }
}

/** Plain output in the log files: no colour codes. */
function childEnv(): NodeJS.ProcessEnv {
  const { FORCE_COLOR: _force, ...rest } = process.env;
  // verify never reaches a real agent, whatever the shell has set.
  return { ...rest, NO_COLOR: '1', AI_ADAPTER: 'none' };
}

function run(suite: Suite): Promise<Result> {
  const log = path.join(LOG_DIR, `${suite.id}.log`);
  const out = createWriteStream(log);
  const started = Date.now();
  out.write(`$ ${suite.command}\n\n`);
  return new Promise((resolve) => {
    const child = spawn(suite.command, { cwd: ROOT, shell: true, stdio: ['ignore', 'pipe', 'pipe'], env: childEnv() });
    child.stdout.pipe(out, { end: false });
    child.stderr.pipe(out, { end: false });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      out.write(`\n[verify] killed after ${SUITE_TIMEOUT_MS / 60_000} min\n`);
      if (child.pid) killTree(child.pid);
    }, SUITE_TIMEOUT_MS);
    const done = (code: number | null, note?: string): void => {
      clearTimeout(timer);
      if (note) out.write(`\n[verify] ${note}\n`);
      out.write(`\n[verify] exit code ${code}\n`);
      out.end(() => resolve({
        suite, outcome: code === 0 && !timedOut ? 'PASS' : 'FAIL', seconds: (Date.now() - started) / 1000, log,
      }));
    };
    child.once('error', (error) => done(null, `spawn error: ${error.message}`));
    child.once('close', (code) => done(code));
  });
}

function tail(file: string, lines: number): string {
  return readFileSync(file, 'utf8').trimEnd().split('\n').slice(-lines).join('\n');
}

function table(results: Map<string, Result>): string {
  const rows = BRIEF.map(({ line, suites }) => {
    const outcomes = suites.map((id) => results.get(id)?.outcome ?? 'SKIP');
    const outcome: Outcome | 'NOT RUN' = outcomes.includes('FAIL') ? 'FAIL' : outcomes.every((o) => o === 'PASS') ? 'PASS' : 'NOT RUN';
    return `| ${line} | ${suites.join(', ')} | ${outcome} |`;
  });
  return ['| Brief line | Proven by | Result |', '| --- | --- | --- |', ...rows].join('\n');
}

function suiteTable(results: Result[]): string {
  const rows = results.map(({ suite, outcome, seconds }) => `| ${suite.id} | ${suite.what} | ${outcome} | ${seconds.toFixed(0)} s |`);
  return ['| Suite | What | Result | Time |', '| --- | --- | --- | --- |', ...rows].join('\n');
}

async function main(): Promise<void> {
  const only = listArg('only');
  const skip = listArg('skip') ?? [];
  const known = new Set(SUITES.map((s) => s.id));
  for (const id of [...(only ?? []), ...skip]) {
    if (!known.has(id)) throw new Error(`Unknown suite "${id}". Known: ${[...known].join(', ')}`);
  }
  const selected = SUITES.filter((s) => (only ? only.includes(s.id) : true) && !skip.includes(s.id));
  mkdirSync(LOG_DIR, { recursive: true });

  const results = new Map<string, Result>();
  const finished: Result[] = [];
  const started = Date.now();
  console.log(`verify: ${selected.length} suite(s), logs in ${LOG_DIR}`);
  for (const suite of selected) {
    process.stdout.write(`  ${suite.id.padEnd(12)} running ...\n`);
    const result = await run(suite);
    results.set(suite.id, result);
    finished.push(result);
    console.log(`  ${suite.id.padEnd(12)} ${result.outcome}  ${result.seconds.toFixed(0)} s   ${path.relative(ROOT, result.log)}`);
    if (result.outcome === 'FAIL') console.log(`${tail(result.log, 25).replace(/^/gm, '      | ')}\n`);
  }

  const markdown = [
    `# Verify (${new Date().toISOString()}, ${((Date.now() - started) / 60_000).toFixed(1)} min)`,
    '',
    suiteTable(finished),
    '',
    table(results),
    '',
  ].join('\n');
  writeFileSync(path.join(LOG_DIR, 'verify-table.md'), markdown);
  console.log(`\n${table(results)}\n\nTable also written to ${path.join('verify-logs', 'verify-table.md')}`);
  process.exitCode = finished.some((r) => r.outcome === 'FAIL') ? 1 : 0;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
});

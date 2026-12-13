# Extending snapdoc

Step-by-step recipes for the four most common extensions. For a 10-minute warm-up edit and full folder map, see [docs/product/13-code-overview/document.md](product/13-code-overview/document.md) ([PDF](pdf/13-code-overview.pdf)).

## 1. Add an annotation tool (1 file + 1 export line)

Every annotation tool is discovered automatically from `packages/annotate/src/tools/index.ts`. The editor toolbar, hotkeys, style presets, Konva stage, and PDF compositor all read that single registry (`packages/annotate/src/registry.ts`).

1. Create `packages/annotate/src/tools/<name>.ts` following `packages/annotate/src/tools/mask.ts` (or `rect.ts` for restylable shapes).
   - Define a Zod schema with a unique literal `type`.
   - Call `defineTool<YourItem>({ ... })` from `packages/annotate/src/define.ts`:
     - `type`: unique string ID.
     - `order`: toolbar sort number (existing tools use 10, 20, 30, 40, 50, 52, 60, 70).
     - `label`, `hotkey` (unique; `V` and `C` are reserved for Select and Crop), `icon` (SVG path `d` attribute on a 24x24 viewBox).
     - `handles`: `'box'`, `'line'`, or `'point'`.
     - `create`, `draw(ctx, item, env)`, `bounds`, `translate`, `project`, and `resize` (for `'box'`) or `getPoints`/`setPoints` (for `'line'`).
     - Optional `restyle` (for preset support) and `failClosed` (for redaction tools).
   - Keep all coordinates in the original image's native pixels and draw only through the `Ctx2D` subset in `packages/annotate/src/define.ts` so Konva and `@napi-rs/canvas` render identically.
2. Add one export line to `packages/annotate/src/tools/index.ts`:

```ts
export { callout, type CalloutItem } from './callout';
```

3. Verify registry discovery, compositor goldens, and 0-pixel browser parity:

```bash
npm run test:extend
npm run test:compositor
npm run test:parity
```

## 2. Add a Markdown block

The codec (`packages/markdown/src/codec.ts`) maps `mdast` <-> ProseMirror JSON using the block list in `packages/markdown/src/blocks/index.ts`.

1. Create `packages/markdown/src/blocks/<name>.ts` following `packages/markdown/src/blocks/blockquote.ts` (or `flow.ts` for a custom fenced block).
   - Call `defineBlock({ name, mdast, match?, toPM, fromPM, tiptap? })` from `packages/markdown/src/define.ts`.
   - If the block's `mdast` node contains inline phrasing content (like paragraphs, headings, or table cells), use `definePhrasingBlock` from `packages/markdown/src/blocks/phrasing.ts` so inline HTML and reference nodes round-trip properly.
   - Any `tiptap` extension exported here must be importable in Node (no DOM globals at module load).
2. Import and register the block in the `blocks` array in `packages/markdown/src/blocks/index.ts` (before `rawMarkdown`, and before `codeBlock` if it claims a reserved fenced code language).
3. Only if needed:
   - **Custom Markdown syntax:** add a remark plugin or stringifier handler in `packages/markdown/src/parse.ts`. `codec.ts` itself does not change.
   - **Custom print HTML/CSS:** add rendering in `packages/markdown/src/print/`.
   - **Slash menu item:** add one row to `slashCommands` in `apps/web/src/editor/slash/commands.ts`.
   - **New inline mark:** follow the same pattern in `packages/markdown/src/marks/` (keep schema order in `marks/index.ts`; `test/extensions.test.ts` checks it).
4. Verify byte-identical round-tripping:

```bash
npm run test:roundtrip
npm test -w @snapdoc/markdown
```

## 3. Add an `AiPort` adapter (e.g., Codex or Ollama)

All AI features (writing, summaries, selection transforms, and process maps) call `AiPort` in `apps/server/src/ports.ts`. Adding a provider requires no changes to routes, prompts, validators, or the UI review card.

1. Add the new provider literal to `AiProviderSchema` in `packages/contracts/src/ai.ts` (for example `'ollama'` or `'codex-cli'`).
2. Create `apps/server/src/adapters/ai-<provider>.ts` implementing `AiPort`:
   - `readonly provider`: matches the new `AiProviderSchema` literal.
   - `status(opts?: { force?: boolean }): Promise<AiStatus>`: cache availability; never reject — map failures to an `AiStatusReason` (`not_installed`, `not_logged_in`, `probe_failed`).
   - `stream(req: AiRequest, signal: AbortSignal): AsyncIterable<AiChunk>`: send `req.system` as the system instruction and `req.user` as untrusted user input; yield `{ type: 'text', delta }` chunks and finish with exactly one `{ type: 'result', text, durationMs, model }`; respect `signal` and `req.timeouts`; throw `AiError(code)` on failures.
   - `dispose(): Promise<void>`: kill any child processes or abort in-flight requests; must be idempotent.
3. Wire the adapter in `selectAi()` inside `apps/server/src/app.ts` under a new `AI_ADAPTER=<name>` value (keep the `NODE_ENV=test` / `VITEST` guard so live providers never run automatically in unit tests).
4. Add unit tests for status probing, streaming, timeout, cancellation, and disposal (follow `apps/server/test/ai-claude-cli.test.ts` and `apps/server/test/ai-select.test.ts`):

```bash
npm test -w @snapdoc/server -- ai-select
npm test -w @snapdoc/server -- ai-service
```

## 4. Add a verify suite

`npm run verify` (`scripts/verify.ts`) runs every proof suite as a child process with `AI_ADAPTER=none`, logs each run to `verify-logs/<id>.log`, and writes `verify-logs/verify-table.md`.

1. Add your test file and Vitest script in the owning workspace's `package.json` (for example `apps/server/package.json` or `packages/annotate/package.json`).
2. Add a forwarding script in the root `package.json` (for example `"test:my-suite": "npm run test:my-suite -w @snapdoc/server"`).
3. Register the suite in `SUITES` and reference its `id` in the relevant requirement row(s) of `BRIEF` inside `scripts/verify.ts` (if it needs the built web bundle, prefix the command with `npm run build && `).
4. Run just your new suite and check its log:

```bash
npm run verify -- --only=<your-id>
```

Check `verify-logs/<your-id>.log` and `verify-logs/verify-table.md`, then run the full 5-command gate listed in [AGENTS.md](../AGENTS.md).

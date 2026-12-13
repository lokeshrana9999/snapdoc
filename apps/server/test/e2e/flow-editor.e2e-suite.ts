/**
 * Phase 7.5b acceptance: the process-map editor in the BUILT web app (`npm run test:flow-editor`).
 *
 * The SSO story (plans/astra/phase75-plan.md, "Acceptance story") runs once per motion preference
 * (`reducedMotion: 'no-preference'` and `'reduce'`) at 1440 x 960, on sample 01-sso-onboarding-guide
 * with a FakeAiAdapter injected; the global AI_ADAPTER stays none. Around it: the no-AI build, the
 * cancellation and late-response cases, keyboard-only and touch use, layout at 1440 and 390 px, and
 * the motion gate. Selectors follow the DOM contract in plans/phase75/7.5b-agent-rules.md: roles and
 * names first, then the data attributes. No test waits on a fixed sleep: every wait is a role, a
 * state attribute, a focus or a counter.
 *
 * "The bytes are unchanged" compares the editor's own serialized document and undo depth
 * (flow-helpers `marks`), so it never waits for an autosave; saved bytes are checked separately
 * through the API after the "Saved" badge.
 */
import type { Page } from 'playwright';
import {
  describeDiff, diffGraphs, firstVacantCell, fitLabel, graphFromSteps, incidentEdges, isNumberedHeading,
  parse, placeLogical, serialize, stripStepPrefix, toLogical, type FlowGraph,
} from '@snapdoc/flow';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FLOW_FIXTURES, FakeAiAdapter } from '../../src/adapters/ai-fake.js';
import { DOC1, DOC2, DOC3, editor, saved, startE2E, waitForMarkdown, type E2E } from './harness.js';
import {
  BEFORE_MAP, DESKTOP, MOTIONS, PHONE, SEED_GRAPH,
  addNodeNamed, askChange, canvasRoot, chooser, clickView, connectNodes, docBytes, dragNode, edgeDrawn, edgeGroup, edgeKeys,
  enteringOpacities, finishAnimations, flowBodies, insertedMapReady, flowSources, flowStatus, flowView, focusBlock, insideWindowWidth,
  labelEdge, mapInstruction, mapTool, mapTools, marks, newEmptyLine, newFlowPage, nodeGroup, nodeIds, nodeInfo, nodeInfos,
  nodeVisibility, norm, openFlowDoc, overflowReport, pageErrors, pauseEntranceHalfway, processToolbar, putMarkdown,
  rememberBaselines, renameByDoubleClick, reviewRegion, runningAnimations, seedFlow, shownNodeIds, snapshot, sourceBox,
  sourceRegion, startFlowServer, statusText, stillTo, switchDoc, titleOf, TOOLBAR_SELECTOR, undoDepth, until,
  vacantCells, waitForFocusIn, waitForNodeAt, waitReview, waitReviewGone, withPage, baseline,
  type FlowServer, type Motion, type Snapshot,
} from './flow-helpers.js';

// ---------------------------------------------------------------------------------------------
// Fixture instructions (keywords of the fake adapter's flow responder: FLOW_FIXTURES.keywords)
// ---------------------------------------------------------------------------------------------

/** The plan's failed-pilot branch; contains the `retry` keyword. */
const RETRY = 'add a failed pilot branch retry';
const SUPPORT = 'add a support branch';
const BAD_GRAPH = 'bad graph';
const SLOW = 'slow';
const SLOW_RETRY = 'slow retry';
const BUSY = 'busy';
const TIMEOUT = 'timeout';

// ---------------------------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------------------------

/** The numbered headings of a document, prefix stripped: what "From steps" is meant to find. */
function numberedTitles(markdown: string): string[] {
  return markdown.split('\n').flatMap((line) => {
    const m = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    const text = m?.[1];
    return text !== undefined && isNumberedHeading(text) ? [stripStepPrefix(text)] : [];
  });
}

function graphFromMarkdown(markdown: string, index = 0): FlowGraph {
  const body = flowBodies(markdown)[index];
  if (body === undefined) throw new Error(`no snapdoc-flow fence #${index} in: ${markdown.slice(-400)}`);
  const result = parse(body);
  if (!result.ok) throw new Error(`fence #${index} does not parse: ${result.errors.join('; ')}`);
  return result.graph;
}

/** Wait until the SAVED markdown has a map that satisfies `ok`; returns that graph. */
async function waitForSavedGraph(server: E2E, docId: string, ok: (graph: FlowGraph) => boolean, index = 0): Promise<FlowGraph> {
  let graph: FlowGraph | undefined;
  await waitForMarkdown(server, docId, (markdown) => {
    try {
      const candidate = graphFromMarkdown(markdown, index);
      if (!ok(candidate)) return false;
      graph = candidate;
      return true;
    } catch {
      return false;
    }
  });
  if (!graph) throw new Error('unreachable');
  return graph;
}

/** The plan's retry proposal for `start`, exactly as the fake will answer and the app will place it. */
function retryPlan(start: FlowGraph) {
  const placed = placeLogical(FLOW_FIXTURES.retry(toLogical(start)), start);
  if (!placed.ok) throw new Error(`the retry fixture does not place: ${placed.message}`);
  const diff = diffGraphs(start, placed.graph);
  return { graph: placed.graph, diff, text: describeDiff(diff), addedIds: diff.addedNodes };
}

/** Put the caret on a new empty root line, type /flow and choose the "Flow" row; returns the chooser. */
async function openChooser(page: Page) {
  await newEmptyLine(page);
  await page.keyboard.type('/flow');
  await page.getByRole('option', { name: /^Flow\b/ }).click();
  const dialog = chooser(page);
  await dialog.waitFor();
  return dialog;
}

const isToolbarFocused = (page: Page): Promise<boolean> =>
  page.evaluate((sel) => document.activeElement?.closest(sel) != null, TOOLBAR_SELECTOR);

async function focusedNodeId(page: Page): Promise<string> {
  return page.evaluate(() => document.activeElement?.closest('g[data-node]')?.getAttribute('data-node') ?? '');
}

/** The selected node is `id`; if focusing it did not select it, a Space press does (button semantics). */
async function ensureSelected(page: Page, id: string): Promise<void> {
  if ((await nodeInfo(page, id)).selected) return;
  await page.keyboard.press('Space');
  await until(`node ${id} selected`, async () => (await nodeInfo(page, id)).selected, 5000);
}

/** No running decorative animation anywhere (the save badge's own pulse excluded). */
async function expectNoRunningAnimations(page: Page, when: string): Promise<void> {
  const running = await runningAnimations(page);
  expect.soft(running, `running animations ${when}: ${JSON.stringify(running)}`).toEqual([]);
}

const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');

// ---------------------------------------------------------------------------------------------
// What the two motion runs recorded, compared at the end
// ---------------------------------------------------------------------------------------------

interface Checkpoints {
  ready?: Snapshot & { diff: string };
  accepted?: Snapshot;
  final?: Snapshot;
}
const captured: Record<Motion, Checkpoints> = { 'no-preference': {}, reduce: {} };

// ---------------------------------------------------------------------------------------------
// The harness boots and the editor handle the helpers read is there (fails first when it is not)
// ---------------------------------------------------------------------------------------------

describe('harness smoke', () => {
  let server: FlowServer;

  beforeAll(async () => {
    server = await startFlowServer();
    await rememberBaselines(server);
  });
  afterAll(async () => {
    await server?.close();
  });

  it('opens the SSO sample, honours reducedMotion, and reads document bytes and undo depth', async () => {
    await withPage(server, { motion: 'reduce', viewport: DESKTOP }, async (page) => {
      await openFlowDoc(server, page, DOC1);
      expect((await docBytes(page)).length).toBeGreaterThan(100);
      expect(await undoDepth(page)).toBe(0);
      expect(await flowSources(page)).toEqual([]);
      expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
      expect(await flowView(page).count()).toBe(0);
      expect(await canvasRoot(page).count()).toBe(0);
      expect(await flowStatus(page).count()).toBe(0);
    });
  });
});

// ---------------------------------------------------------------------------------------------
// The suite, once per motion preference
// ---------------------------------------------------------------------------------------------

describe.each(MOTIONS)('flow editor with reducedMotion %s', (motion) => {
  let e2e: E2E;
  let fake: FakeAiAdapter;
  let titles: string[];
  let start: FlowGraph;
  let plan: ReturnType<typeof retryPlan>;

  beforeAll(async () => {
    fake = new FakeAiAdapter({ chunkDelayMs: 5 });
    e2e = await startE2E({ ai: fake });
    await rememberBaselines(e2e);
    titles = numberedTitles(baseline(e2e, DOC1));
    const graph = graphFromSteps(titles);
    if (!graph) throw new Error('the SSO sample has no numbered headings');
    start = graph;
    plan = retryPlan(start);
  });
  afterEach(async () => {
    // Nothing a test started may outlive it.
    await until('the fake AI to be idle', () => fake.active === 0, 10_000);
  });
  afterAll(async () => {
    await e2e?.close();
  });

  // -------------------------------------------------------------------------------------------
  // 1. The SSO story at 1440 x 960. One page, tests in order: each builds on the one before.
  // -------------------------------------------------------------------------------------------

  describe('SSO story at 1440 x 960', () => {
    let page: Page;
    let reviewedBytes = '';

    beforeAll(async () => {
      page = await newFlowPage(e2e, { motion, viewport: DESKTOP });
      await openFlowDoc(e2e, page, DOC1);
    });
    afterAll(async () => {
      await page?.context().close().catch(() => undefined);
    });
    // A failed test must not leave a layer open for the next one (that would only hide the real failure).
    beforeEach(async () => {
      if ((await page.locator('[data-review]').count()) > 0) {
        await reviewRegion(page).getByRole('button', { name: /^(Discard|Cancel)$/ }).first().click();
        await page.locator('[data-review]').waitFor({ state: 'detached' });
      }
      if ((await sourceRegion(page).count()) > 0) {
        await sourceRegion(page).getByRole('button', { name: 'Cancel', exact: true }).click();
        await sourceRegion(page).waitFor({ state: 'detached' });
      }
      await page.emulateMedia({ reducedMotion: motion });
    });

    it('/flow on an empty root line, From steps: three steps in order, then the map matches the stripped headings', async () => {
      expect(titles).toHaveLength(3);
      expect(titles[0]).toBe('Configure Identity Provider Metadata');

      const dialog = await openChooser(page);
      await dialog.getByRole('button', { name: 'Start blank', exact: true }).waitFor();
      await dialog.getByRole('button', { name: 'Generate', exact: true }).waitFor(); // AI is available here
      expect(await page.locator('.flow-placeholder').count(), 'the empty line is marked while the chooser is open').toBe(1);

      await dialog.getByRole('button', { name: 'From steps', exact: true }).click();
      const items = dialog.getByRole('listitem');
      await until('three steps listed', async () => (await items.count()) === 3);
      const listed = (await items.allInnerTexts()).map(norm);
      listed.forEach((text, i) => expect([titles[i], fitLabel(titles[i] ?? '')], `step ${i + 1} as listed`).toContain(text));
      await dialog.getByText(/\b3 steps\b/).first().waitFor();
      expect(await dialog.getByText(/Only the first 12 steps are used/).count(), 'three steps do not hit the limit').toBe(0);

      await dialog.getByRole('button', { name: 'Insert map', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      await insertedMapReady(page);
      expect(await page.locator('.flow-placeholder').count(), 'the placeholder is gone after the insert').toBe(0);

      const nodes = await nodeInfos(page);
      expect(nodes.map((n) => n.id)).toEqual(['s1', 's2', 's3']);
      expect(nodes.map((n) => n.kind)).toEqual(['start', 'step', 'end']);
      expect(nodes.map((n) => n.label)).toEqual(start.nodes.map((n) => n.label));
      expect(nodes.every((n) => !/^step\s*\d/i.test(n.label)), 'the "Step N:" prefix is stripped').toBe(true);
      expect(await edgeKeys(page)).toEqual(['s1>s2', 's2>s3']);

      await waitForSavedGraph(e2e, DOC1, (g) => g.nodes.length === 3 && g.edges.length === 2);
      await saved(page);
    });

    it('Change map: the review shows explicit counts, toggles by click and key, and Discard leaves the bytes alone', async () => {
      await focusBlock(page);
      const before = await marks(page);
      const asked = fake.requests.length;

      await askChange(page, RETRY);
      await waitReview(page, 'ready');
      await reviewRegion(page).waitFor();
      expect(fake.requests.length, 'one run for one Change map').toBe(asked + 1);
      const sent = fake.requests.at(-1);
      expect(sent?.feature).toBe('flowChange');
      expect(sent?.user, 'the AI envelope carries no coordinates').not.toMatch(/"x"\s*:/);
      expect(sent?.user, 'the AI envelope carries no document text').not.toContain('Okta');

      const diff = norm(await page.locator('[data-flow-diff]').innerText());
      expect(diff).toContain(plan.text);
      expect(diff, 'explicit counts, not a vague summary').toMatch(/\d+ steps? added/);

      // Under reduced motion nothing animates and the entering nodes are final at once.
      if (motion === 'reduce') await expectNoRunningAnimations(page, 'when the proposal is ready');

      await clickView(page, 'Proposed');
      await until('the proposed map is drawn', async () => sameSet(await shownNodeIds(page), plan.graph.nodes.map((n) => n.id)));
      if (motion === 'reduce') expect(await enteringOpacities(page), 'entering nodes are final at once').toEqual(plan.addedIds.map(() => 1));
      const entering = await page.locator('.flow-view g[data-node][data-enter]').evaluateAll((els) => els.map((e) => e.getAttribute('data-node') ?? ''));
      expect(sameSet(entering, plan.addedIds), `only the added nodes enter (${plan.addedIds.join(', ')}), got ${entering.join(', ')}`).toBe(true);

      // The "ready" checkpoint: the same under both motion preferences once animations are done.
      await finishAnimations(page);
      captured[motion].ready = { ...(await snapshot(page)), diff };

      const originalIds = start.nodes.map((n) => n.id);
      await clickView(page, 'Original');
      await until('the original map is drawn', async () => sameSet(await shownNodeIds(page), originalIds));
      expect(await page.locator('.flow-view g[data-node][data-enter]').count(), 'nothing enters in the Original view').toBe(0);
      await page.keyboard.press('o');
      await until('o shows the proposal', async () => sameSet(await shownNodeIds(page), plan.graph.nodes.map((n) => n.id)));
      await page.keyboard.press('o');
      await until('o shows the original again', async () => sameSet(await shownNodeIds(page), originalIds));

      // Nothing was written while comparing.
      expect(await marks(page), 'comparing does not touch the document').toEqual(before);

      await reviewRegion(page).getByRole('button', { name: 'Discard', exact: true }).click();
      await waitReviewGone(page);
      await waitForFocusIn(page, TOOLBAR_SELECTOR);
      expect(await marks(page), 'Discard leaves the bytes and undo depth unchanged').toEqual(before);
      expect(await page.locator('[data-enter]').count()).toBe(0);
      reviewedBytes = before.bytes;
      await saved(page);
      expect((await e2e.getDoc(DOC1)).markdown).toContain(serialize(start));
    });

    it('motion gate: half-time still of the entrance, then the OS preference flipped mid-preview', async () => {
      await focusBlock(page);
      const before = await marks(page);
      await askChange(page, RETRY);
      await waitReview(page, 'ready');
      await clickView(page, 'Proposed');

      if (motion === 'reduce') {
        // Reversal under reduced motion: instant, final geometry, nothing running.
        await clickView(page, 'Original');
        await clickView(page, 'Proposed');
        await until('the proposed map is drawn', async () => sameSet(await shownNodeIds(page), plan.graph.nodes.map((n) => n.id)));
        await expectNoRunningAnimations(page, 'after a reversal under reduce');
        expect((await enteringOpacities(page)).every((o) => o === 1)).toBe(true);
      } else {
        // Restart the entrance (a reversal interrupts it), pause it at half time, take the diagnostic still.
        await clickView(page, 'Original');
        await clickView(page, 'Proposed');
        const still = await pauseEntranceHalfway(page);
        expect(still, 'an entrance animation should run when the proposal is shown').not.toBeNull();
        expect(still?.paused).toBeGreaterThan(0);
        expect(still?.durationMs, 'the entrance is bounded (320 ms fade)').toBeLessThanOrEqual(400);
        expect(still?.opacities.every((o) => o > 0 && o < 1), `paused halfway: opacities ${JSON.stringify(still?.opacities)}`).toBe(true);
        await stillTo(page, 'flow-entrance-halfway.png');
        await finishAnimations(page);
        await expectNoRunningAnimations(page, 'after finishing the entrance');
        expect((await enteringOpacities(page)).every((o) => o === 1)).toBe(true);
      }

      // The OS preference changes while the preview is open: nothing decorative runs under reduce ...
      await page.emulateMedia({ reducedMotion: 'reduce' });
      try {
        await clickView(page, 'Original');
        await clickView(page, 'Proposed');
        await until('the proposed map is drawn', async () => sameSet(await shownNodeIds(page), plan.graph.nodes.map((n) => n.id)));
        await expectNoRunningAnimations(page, 'right after the OS preference flipped to reduce');
        expect((await enteringOpacities(page)).every((o) => o === 1), 'entering nodes are final at once').toBe(true);

        // ... and the preference is read live, not once at load: flipped back, the entrance runs again.
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await clickView(page, 'Original');
        await clickView(page, 'Proposed');
        const again = await pauseEntranceHalfway(page);
        expect(again, 'after flipping to no-preference the entrance should animate again').not.toBeNull();
        await finishAnimations(page);
      } finally {
        await page.emulateMedia({ reducedMotion: motion });
      }
      await expectNoRunningAnimations(page, 'once every animation has finished');

      await reviewRegion(page).getByRole('button', { name: 'Discard', exact: true }).click();
      await waitReviewGone(page);
      expect(await marks(page), 'a preview that is discarded changes nothing').toEqual(before);
    });

    it('rapid compare, decline, retry and accept: one undo step, no stale highlight, focus back on the toolbar', async () => {
      await focusBlock(page);
      const before = await marks(page);
      expect(before.bytes).toBe(reviewedBytes);

      // First run: compare back and forth quickly, then decline.
      await askChange(page, RETRY);
      await waitReview(page, 'ready');
      for (let i = 0; i < 3; i++) {
        await clickView(page, 'Original');
        await clickView(page, 'Proposed');
      }
      await page.keyboard.press('o');
      await page.keyboard.press('o');
      await reviewRegion(page).getByRole('button', { name: 'Discard', exact: true }).click();
      await waitReviewGone(page);
      expect(await marks(page)).toEqual(before);
      expect(await page.locator('[data-enter]').count(), 'no stale highlight after a decline').toBe(0);

      // Second run: same instruction again, compare, accept.
      await askChange(page, RETRY);
      await waitReview(page, 'ready');
      await clickView(page, 'Original');
      await clickView(page, 'Proposed');
      await until('the proposed map is drawn', async () => sameSet(await shownNodeIds(page), plan.graph.nodes.map((n) => n.id)));
      await reviewRegion(page).getByRole('button', { name: 'Accept', exact: true }).click();
      await waitReviewGone(page);

      // Accept: the new nodes are in, focus is on a toolbar control, nothing is left over.
      await waitForFocusIn(page, TOOLBAR_SELECTOR);
      expect(await isToolbarFocused(page)).toBe(true);
      expect(sameSet(await nodeIds(page), plan.graph.nodes.map((n) => n.id))).toBe(true);
      for (const key of plan.diff.addedEdges) await edgeGroup(page, key).waitFor();
      expect(await page.locator('[data-enter]').count(), 'no stale highlight after accepting').toBe(0);
      const after = await marks(page);
      expect(after.depth, 'Accept commits once: exactly one undo step').toBe(before.depth + 1);
      expect(after.bytes).not.toBe(before.bytes);
      if (motion === 'reduce') await expectNoRunningAnimations(page, 'right after Accept under reduce');

      // The saved fence is exactly the proposal, and no delayed write arrives behind it.
      const savedGraph = await waitForSavedGraph(e2e, DOC1, (g) => g.nodes.length === plan.graph.nodes.length);
      expect(savedGraph).toEqual(plan.graph);
      await saved(page);
      expect(await undoDepth(page)).toBe(before.depth + 1);
      if (motion === 'reduce') await expectNoRunningAnimations(page, 'after the save under reduce');

      await finishAnimations(page);
      captured[motion].accepted = await snapshot(page);
    });

    it('drag to a vacant cell moves the node; an occupied drop is refused with feedback and changes nothing', async () => {
      await focusBlock(page);
      const vacant = await vacantCells(page);
      const target = vacant.at(-1);
      expect(target, 'the drawn sheet has a vacant cell to drop on').toBeDefined();
      if (!target) return;
      const before = await marks(page);
      const origin = await nodeInfo(page, 'review_claims');

      await dragNode(page, 'review_claims', target, async () => {
        await page.locator('.flow-view [data-flow-canvas][data-dragging="true"]').waitFor();
        await page.locator('.flow-view [data-part="snap"]').first().waitFor();
        expect(await undoDepth(page), 'nothing is committed while the pointer moves').toBe(before.depth);
      });
      await waitForNodeAt(page, 'review_claims', target);
      await page.locator('.flow-view [data-flow-canvas]:not([data-dragging="true"])').first().waitFor();
      expect(await page.locator('.flow-view [data-part="snap"]').count(), 'the snap marker goes with the drag').toBe(0);
      expect(await undoDepth(page), 'one drop is one undo step').toBe(before.depth + 1);
      const graph = await waitForSavedGraph(e2e, DOC1, (g) => g.nodes.some((n) => n.id === 'review_claims' && n.x === target.x && n.y === target.y));
      expect(graph.nodes.find((n) => n.id === 'review_claims')).toMatchObject({ x: target.x, y: target.y });
      await saved(page);

      // Occupied cell: back to where it was, "Cell taken", bytes and undo depth unchanged.
      const settled = await marks(page);
      const taken = await nodeInfo(page, 's2');
      await dragNode(page, 'review_claims', { x: taken.x, y: taken.y });
      await until('the cell-taken feedback', async () => (await statusText(page)).includes(`Cell taken by ${taken.label}`));
      await waitForNodeAt(page, 'review_claims', target);
      expect(await marks(page), 'an occupied drop changes neither bytes nor undo depth').toEqual(settled);
      expect(origin.x === target.x && origin.y === target.y, 'the target differs from the start cell').toBe(false);
    });

    it('rename (double-click, Enter), add node, connect to a target, label the new link', async () => {
      await focusBlock(page);

      // Rename the decision.
      const beforeRename = await undoDepth(page);
      await renameByDoubleClick(page, 'pilot_check', 'Pilot approved?');
      expect((await nodeInfo(page, 'pilot_check')).label).toBe('Pilot approved?');
      await nodeGroup(page, 'pilot_check').and(page.locator('[aria-label="Pilot approved? (decision)"]')).waitFor();
      expect(await undoDepth(page)).toBe(beforeRename + 1);

      // Add a node at the first vacant cell.
      const graphNow = parse((await flowSources(page))[0] ?? '');
      if (!graphNow.ok) throw new Error('the map no longer parses');
      const expectedCell = firstVacantCell(graphNow.graph);
      if (!expectedCell) throw new Error('no vacant cell');
      const beforeAdd = await undoDepth(page);
      const fresh = await addNodeNamed(page, 'Fix mapping', async (id) => {
        const added = await nodeInfo(page, id);
        expect({ x: added.x, y: added.y }, 'the new node takes the first vacant cell').toEqual(expectedCell);
        expect(added.label).toBe('New step');
        expect(await undoDepth(page), 'adding is one undo step (the name field is open)').toBe(beforeAdd + 1);
      });
      expect((await nodeInfo(page, fresh)).label).toBe('Fix mapping');
      expect(await undoDepth(page), 'naming it is a second step').toBe(beforeAdd + 2);

      // Connect it back to the attribute-mapping step: select, Connect, then click the target.
      const beforeConnect = await undoDepth(page);
      await connectNodes(page, fresh, 's2');
      expect(await edgeKeys(page)).toContain(`${fresh}>s2`);
      expect(await undoDepth(page)).toBe(beforeConnect + 1);

      // Click the new link where it is drawn and label it.
      const beforeLabel = await undoDepth(page);
      await labelEdge(page, `${fresh}>s2`, 'Retry');
      await edgeDrawn(page, `${fresh}>s2`).getByText("Retry").first().waitFor();
      expect(await undoDepth(page)).toBe(beforeLabel + 1);

      const graph = await waitForSavedGraph(e2e, DOC1, (g) => g.edges.some((e) => e.from === fresh && e.to === 's2' && e.label === 'Retry'));
      expect(graph.nodes.find((n) => n.id === fresh)).toMatchObject({ label: 'Fix mapping' });
      expect(graph.nodes.find((n) => n.id === 'pilot_check')).toMatchObject({ label: 'Pilot approved?' });
      await saved(page);
    });

    it('Source: edit a label and Apply; invalid JSON keeps the draft and shows the alert; Cancel changes nothing', async () => {
      await focusBlock(page);
      const sourceButton = processToolbar(page).getByRole('button', { name: 'Source', exact: true });

      // Edit a label and Apply.
      await sourceButton.click();
      await sourceRegion(page).waitFor();
      await sourceBox(page).waitFor();
      const text = await sourceBox(page).inputValue();
      const parsed = parse(text);
      if (!parsed.ok) throw new Error('the Source panel opened on an invalid map');
      const edited: FlowGraph = { ...parsed.graph, nodes: parsed.graph.nodes.map((n) => (n.id === 's1' ? { ...n, label: 'Configure Okta SAML' } : n)) };
      const beforeApply = await undoDepth(page);
      await sourceBox(page).fill(serialize(edited));
      await sourceRegion(page).getByRole('button', { name: 'Apply', exact: true }).click();
      await sourceRegion(page).waitFor({ state: 'detached' });
      expect((await nodeInfo(page, 's1')).label).toBe('Configure Okta SAML');
      expect(await undoDepth(page), 'Apply is one undo step').toBe(beforeApply + 1);
      await waitForFocusIn(page, TOOLBAR_SELECTOR);

      // Invalid JSON: the alert shows, the panel stays open, the draft is kept, nothing is written.
      const settled = await marks(page);
      await sourceButton.click();
      await sourceBox(page).waitFor();
      const broken = '{ "v": 1, "nodes": [';
      await sourceBox(page).fill(broken);
      await sourceRegion(page).getByRole('button', { name: 'Apply', exact: true }).click();
      const alert = sourceRegion(page).getByRole('alert');
      await alert.waitFor();
      expect(norm(await alert.innerText()).length, 'the alert says what is wrong').toBeGreaterThan(0);
      expect(await sourceBox(page).inputValue(), 'the invalid draft is kept').toBe(broken);
      expect(await marks(page), 'a refused Apply writes nothing').toEqual(settled);

      // A label that cannot fit two lines is refused too.
      const overflow: FlowGraph = { ...edited, nodes: edited.nodes.map((n) => (n.id === 's1' ? { ...n, label: 'WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW' } : n)) };
      await sourceBox(page).fill(serialize(overflow));
      await sourceRegion(page).getByRole('button', { name: 'Apply', exact: true }).click();
      await alert.waitFor();
      expect(await marks(page)).toEqual(settled);

      // Cancel discards the draft; focus returns to the Source button.
      await sourceRegion(page).getByRole('button', { name: 'Cancel', exact: true }).click();
      await sourceRegion(page).waitFor({ state: 'detached' });
      expect(await marks(page), 'Cancel leaves the bytes unchanged').toEqual(settled);
      await waitForFocusIn(page, TOOLBAR_SELECTOR);
      expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe('Source');

      // Escape is Cancel as well.
      await sourceButton.click();
      await sourceBox(page).fill('{}');
      await page.keyboard.press('Escape');
      await sourceRegion(page).waitFor({ state: 'detached' });
      expect(await marks(page)).toEqual(settled);
      await waitForFocusIn(page, TOOLBAR_SELECTOR);
      expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe('Source');
    });

    it('save and reopen: the positions persist', async () => {
      const here = await flowSources(page);
      await waitForMarkdown(e2e, DOC1, (m) => m.includes(here[0] ?? '?'));
      await saved(page);
      const drawn = await nodeInfos(page);

      await page.reload();
      await editor(page).waitFor({ state: 'visible' });
      // The interactive layer (its nodes carry the label and kind compared below); the canvas code loads on demand and the plain drawing shows first.
      await page.locator('.flow-view [data-part="hit"] g[data-node]').first().waitFor();
      await until('the same nodes are drawn', async () => (await nodeInfos(page)).length === drawn.length);
      const reopened = await nodeInfos(page);
      expect(reopened.map(({ id, label, kind, x, y }) => ({ id, label, kind, x, y }))).toEqual(drawn.map(({ id, label, kind, x, y }) => ({ id, label, kind, x, y })));
      expect(await flowSources(page)).toEqual(here);
      expect(await undoDepth(page), 'a reopened document starts with no undo history').toBe(0);
    });

    it('Ctrl+Z with the editor focused reverts exactly one map change', async () => {
      await focusBlock(page);
      const vacant = await vacantCells(page);
      expect(vacant.length, 'two vacant cells for two moves').toBeGreaterThanOrEqual(2);
      const [first, second] = vacant;
      if (!first || !second) return;

      const s0 = (await flowSources(page))[0];
      await dragNode(page, 'review_claims', first);
      await waitForNodeAt(page, 'review_claims', first);
      const s1 = (await flowSources(page))[0];
      await dragNode(page, 'pilot_check', second);
      await waitForNodeAt(page, 'pilot_check', second);
      const s2 = (await flowSources(page))[0];
      expect(new Set([s0, s1, s2]).size, 'three different sources').toBe(3);
      expect(await undoDepth(page)).toBe(2);

      // Back to the text: the editor owns Ctrl+Z.
      await editor(page).locator(':scope > p').first().click();
      await page.keyboard.press('Control+z');
      await until('the last move is undone', async () => (await flowSources(page))[0] === s1);
      expect(await undoDepth(page), 'exactly one change was reverted').toBe(1);
      expect((await nodeInfo(page, 'review_claims')).x).toBe(first.x);
      expect((await nodeInfo(page, 'pilot_check')).x, 'the second move is undone').not.toBe(second.x);

      await waitForMarkdown(e2e, DOC1, (m) => m.includes(s1 ?? '?'));
      await saved(page);
      captured[motion].final = await snapshot(page);
      expect(pageErrors(page), 'no uncaught page errors in the whole story').toEqual([]);
    });
  });

  // -------------------------------------------------------------------------------------------
  // 2. AI_ADAPTER=none: the same branch by hand, From steps still works
  // -------------------------------------------------------------------------------------------

  describe('AI off (no ai option)', () => {
    let off: E2E;

    beforeAll(async () => {
      off = await startE2E();
      await rememberBaselines(off);
    });
    afterAll(async () => {
      await off?.close();
    });

    it('shows no AI controls; From steps works; the failed-pilot branch is built by hand', async () => {
      await withPage(off, { motion }, async (page) => {
        await openFlowDoc(off, page, DOC1);
        const dialog = await openChooser(page);
        await dialog.getByRole('button', { name: 'Start blank', exact: true }).waitFor();
        await dialog.getByRole('button', { name: 'From steps', exact: true }).waitFor();
        expect(await dialog.getByRole('button', { name: 'Generate' }).count(), 'no Generate without AI').toBe(0);

        await dialog.getByRole('button', { name: 'From steps', exact: true }).click();
        await dialog.getByRole('button', { name: 'Insert map', exact: true }).click();
        await dialog.waitFor({ state: 'detached' });
        await insertedMapReady(page);
        expect(await nodeIds(page)).toEqual(['s1', 's2', 's3']);

        await focusBlock(page);
        await processToolbar(page).getByRole('button', { name: 'Source', exact: true }).waitFor();
        expect(await mapInstruction(page).count(), 'no Map instruction without AI').toBe(0);
        expect(await processToolbar(page).getByRole('button', { name: 'Change map' }).count(), 'no Change map without AI').toBe(0);

        // Build the branch: a check after the mapping step, and a failed branch back to it.
        const check = await addNodeNamed(page, 'Pilot passed?');
        const review = await addNodeNamed(page, 'Review claims');

        await connectNodes(page, 's2', check);
        await connectNodes(page, check, 's3');
        await labelEdge(page, `${check}>s3`, 'Yes');
        await connectNodes(page, check, review);
        await labelEdge(page, `${check}>${review}`, 'No');
        await connectNodes(page, review, 's2');

        const graph = await waitForSavedGraph(off, DOC1, (g) => g.edges.length === 6);
        expect(graph.nodes.map((n) => n.label)).toEqual([...start.nodes.map((n) => n.label), 'Pilot passed?', 'Review claims']);
        expect(graph.edges).toEqual(expect.arrayContaining([
          { from: check, to: 's3', label: 'Yes' },
          { from: check, to: review, label: 'No' },
          { from: review, to: 's2' },
        ]));
        await saved(page);

        await page.reload();
        await page.locator('.flow-view g[data-node]').first().waitFor();
        await until('all five nodes after reopen', async () => (await nodeIds(page)).length === 5);
        expect(await edgeKeys(page)).toHaveLength(6);
        expect(pageErrors(page)).toEqual([]);
      });
    });

    it('Start blank gives one Start node; Cancel in From steps removes the placeholder and changes no bytes', async () => {
      await withPage(off, { motion }, async (page) => {
        await openFlowDoc(off, page, DOC2);
        await newEmptyLine(page);
        const before = await docBytes(page);
        await page.keyboard.type('/flow');
        await page.getByRole('option', { name: /^Flow\b/ }).click();
        let dialog = chooser(page);
        await dialog.waitFor();
        expect(await page.locator('.flow-placeholder').count()).toBe(1);

        // Cancel from the From steps view.
        await dialog.getByRole('button', { name: 'From steps', exact: true }).click();
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await dialog.waitFor({ state: 'detached' });
        expect(await page.locator('.flow-placeholder').count(), 'cancel removes the placeholder').toBe(0);
        expect(await docBytes(page), 'cancel changes no bytes').toBe(before);
        await waitForFocusIn(page, '.ProseMirror');

        // Start blank on the same line.
        await page.keyboard.type('/flow');
        await page.getByRole('option', { name: /^Flow\b/ }).click();
        dialog = chooser(page);
        await dialog.waitFor();
        await dialog.getByRole('button', { name: 'Start blank', exact: true }).click();
        await insertedMapReady(page);
        const nodes = await nodeInfos(page);
        expect(nodes).toHaveLength(1);
        expect(nodes[0]).toMatchObject({ kind: 'start', x: 100, y: 80 });
        expect(await page.locator('.flow-placeholder').count()).toBe(0);
      });
    });

    it('From steps states the 12-step limit before submit and uses the first twelve', async () => {
      const lines = Array.from({ length: 13 }, (_, i) => `## Step ${i + 1}: Do thing ${i + 1}\n\nBody ${i + 1}.\n`);
      await putMarkdown(off, DOC3, `# Twelve and one\n\n${lines.join('\n')}`);
      await withPage(off, { motion }, async (page) => {
        await openFlowDoc(off, page, DOC3);
        const dialog = await openChooser(page);
        await dialog.getByRole('button', { name: 'From steps', exact: true }).click();
        await dialog.getByText(/Only the first 12 steps are used/).first().waitFor();
        await dialog.getByRole('button', { name: 'Insert map', exact: true }).click();
        await dialog.waitFor({ state: 'detached' });
        await insertedMapReady(page);
        const labels = (await nodeInfos(page)).map((n) => n.label);
        expect(labels).toEqual(Array.from({ length: 12 }, (_, i) => `Do thing ${i + 1}`));
      });
    });
  });

  // -------------------------------------------------------------------------------------------
  // 3. Cancellation, late responses, failures
  // -------------------------------------------------------------------------------------------

  describe('cancellation and failures', () => {
    it('Cancel mid-run: no change, and the review is gone', async () => {
      await withPage(e2e, { motion }, async (page) => {
        await seedFlow(e2e, DOC2);
        await openFlowDoc(e2e, page, DOC2);
        await focusBlock(page);
        const before = await marks(page);
        const asked = fake.requests.length;

        await askChange(page, SLOW);
        await waitReview(page, 'running');
        await reviewRegion(page).getByRole('button', { name: 'Cancel', exact: true }).click();
        await waitReviewGone(page);
        expect(await page.locator('[data-review]').count()).toBe(0);
        expect(await marks(page), 'Cancel changes nothing').toEqual(before);
        // The run was aborted, not left to stream its eight 400 ms chunks.
        await until('the fake to see the abort', () => fake.active === 0, 2000);
        expect(fake.requests.length).toBe(asked + 1);
        await waitForFocusIn(page, TOOLBAR_SELECTOR);
        await saved(page);
        expect((await e2e.getDoc(DOC2)).markdown, 'the server copy is untouched').toContain(serialize(SEED_GRAPH));
      });
    });

    it('a slow run is abandoned when the document switches; coming back shows no stray change', async () => {
      await withPage(e2e, { motion }, async (page) => {
        const seeded = await seedFlow(e2e, DOC2);
        const title2 = titleOf(baseline(e2e, DOC2));
        const title3 = titleOf(baseline(e2e, DOC3));
        await openFlowDoc(e2e, page, DOC2);
        await focusBlock(page);
        const sourceBefore = (await flowSources(page))[0];

        await askChange(page, SLOW_RETRY);
        await waitReview(page, 'running');
        await until('the fake started the run', () => fake.active === 1, 5000);

        await switchDoc(e2e, page, DOC3, title3);
        // Abort on navigation: the stream is cut within a moment, far inside its 3 s of chunks.
        await until('the run to be aborted by the switch', () => fake.active === 0, 2000);
        expect(await page.locator('[data-review]').count(), 'no review survives the switch').toBe(0);

        await switchDoc(e2e, page, DOC2, title2);
        await page.locator('.flow-view g[data-node]').first().waitFor();
        expect(await page.locator('[data-review]').count(), 'no review waits for us when we come back').toBe(0);
        expect((await flowSources(page))[0]).toBe(sourceBefore);
        expect(await undoDepth(page)).toBe(0);
        expect(await nodeIds(page)).toEqual(SEED_GRAPH.nodes.map((n) => n.id));
        await saved(page);
        expect((await e2e.getDoc(DOC2)).markdown, 'DOC2 on the server is exactly what was seeded').toBe(seeded);
        expect((await e2e.getDoc(DOC3)).markdown, 'DOC3 on the server is untouched').toBe(baseline(e2e, DOC3));
      });
    });

    it('bad graph: failed with a message and Retry; Retry asks again; Discard leaves the bytes', async () => {
      await withPage(e2e, { motion }, async (page) => {
        await seedFlow(e2e, DOC2);
        await openFlowDoc(e2e, page, DOC2);
        await focusBlock(page);
        const before = await marks(page);
        const asked = fake.requests.length;

        await askChange(page, BAD_GRAPH);
        await waitReview(page, 'failed');
        const region = reviewRegion(page);
        const alert = region.getByRole('alert');
        await alert.waitFor();
        expect(norm(await alert.innerText()).length, 'the failure says something').toBeGreaterThan(0);
        await region.getByRole('button', { name: 'Retry', exact: true }).waitFor();
        await region.getByRole('button', { name: 'Discard', exact: true }).waitFor();
        expect(await region.getByRole('button', { name: 'Accept', exact: true }).count(), 'nothing to accept').toBe(0);
        expect(await marks(page)).toEqual(before);

        // Retry runs the same instruction again (the fixture fails the same way).
        await region.getByRole('button', { name: 'Retry', exact: true }).click();
        await until('a second request', () => fake.requests.length === asked + 2, 5000);
        await waitReview(page, 'failed');
        await region.getByRole('alert').waitFor();
        expect(await marks(page), 'a failed run never writes').toEqual(before);

        await region.getByRole('button', { name: 'Discard', exact: true }).click();
        await waitReviewGone(page);
        expect(await marks(page)).toEqual(before);
        await waitForFocusIn(page, TOOLBAR_SELECTOR);
        expect(await mapInstruction(page).inputValue(), 'the instruction draft is kept for another try').toBe(BAD_GRAPH);
      });
    });

    it('busy: failed with a message; the map is untouched', async () => {
      await withPage(e2e, { motion }, async (page) => {
        await seedFlow(e2e, DOC2);
        await openFlowDoc(e2e, page, DOC2);
        await focusBlock(page);
        const before = await marks(page);
        await askChange(page, BUSY);
        await waitReview(page, 'failed');
        const alert = reviewRegion(page).getByRole('alert');
        await alert.waitFor();
        expect(norm(await alert.innerText()).length).toBeGreaterThan(0);
        await reviewRegion(page).getByRole('button', { name: 'Retry', exact: true }).waitFor();
        await reviewRegion(page).getByRole('button', { name: 'Discard', exact: true }).click();
        await waitReviewGone(page);
        expect(await marks(page)).toEqual(before);
      });
    });

    it('an edit under an open review makes the proposal stale: Retry or Discard, never a blind Accept', async () => {
      await withPage(e2e, { motion }, async (page) => {
        await seedFlow(e2e, DOC2);
        await openFlowDoc(e2e, page, DOC2);
        await focusBlock(page);
        const vacant = await vacantCells(page);
        const cell = vacant[0];
        if (!cell) throw new Error('no vacant cell to move to');
        await dragNode(page, 'home', cell);
        await waitForNodeAt(page, 'home', cell);
        const moved = await marks(page);

        await askChange(page, SUPPORT);
        await waitReview(page, 'ready');
        // The map changes underneath the review (an undo from the document).
        await editor(page).locator(':scope > p').first().click();
        await page.keyboard.press('Control+z');
        await waitReview(page, 'stale');
        const region = reviewRegion(page);
        await region.getByRole('button', { name: 'Retry', exact: true }).waitFor();
        await region.getByRole('button', { name: 'Discard', exact: true }).waitFor();
        const accept = region.getByRole('button', { name: 'Accept', exact: true });
        expect((await accept.count()) === 0 || (await accept.isDisabled()), 'a stale proposal cannot be accepted').toBe(true);
        expect((await marks(page)).bytes, 'the undo happened').not.toBe(moved.bytes);

        // Retry starts over from the live map.
        await region.getByRole('button', { name: 'Retry', exact: true }).click();
        await waitReview(page, 'ready');
        await region.getByRole('button', { name: 'Discard', exact: true }).click();
        await waitReviewGone(page);
      });
    });
  });

  // -------------------------------------------------------------------------------------------
  // 4. Keyboard only
  // -------------------------------------------------------------------------------------------

  describe('keyboard only', () => {
    it('Tab to a node; arrows move it; Enter renames; Escape cancels; Delete asks and Keep keeps', async () => {
      await withPage(e2e, { motion }, async (page) => {
        await seedFlow(e2e, DOC2);
        await openFlowDoc(e2e, page, DOC2);

        // Saved can precede the lazy canvas. Require the actual tab stops before walking them.
        await insertedMapReady(page);
        // Into the map from the paragraph before it.
        await editor(page).getByText(BEFORE_MAP, { exact: true }).click();
        await page.keyboard.press('End');
        let reached = '';
        // Tab leaves the editor host and walks its focusable content in document order (images, code blocks, ...).
        for (let i = 0; i < 80 && !reached; i++) {
          await page.keyboard.press('Tab');
          reached = await focusedNodeId(page);
        }
        expect(reached, 'Tab reaches a node').toBe('join');
        await page.locator('.flow-view[data-focused="true"]').waitFor();
        await ensureSelected(page, 'join');

        // Arrows: one cell at a time; an occupied cell is refused.
        const arrived = await marks(page);
        await page.keyboard.press('ArrowRight'); // Map claims sits there
        await until('the refusal is announced', async () => (await statusText(page)).includes('Cell taken by Map claims'));
        expect(await marks(page), 'a refused move changes nothing').toEqual(arrived);
        expect((await nodeInfo(page, 'join')).x).toBe(100);

        await page.keyboard.press('ArrowDown');
        await waitForNodeAt(page, 'join', { x: 100, y: 240 });
        expect(await undoDepth(page)).toBe(arrived.depth + 1);
        expect(await focusedNodeId(page), 'focus stays on the moved node').toBe('join');
        await page.keyboard.press('ArrowRight');
        await waitForNodeAt(page, 'join', { x: 300, y: 240 });
        expect(await undoDepth(page)).toBe(arrived.depth + 2);
        expect(await focusedNodeId(page)).toBe('join');

        // Enter renames; Escape cancels and puts focus back on the node.
        const label = page.getByRole('textbox', { name: 'Node label' });
        const beforeRename = await marks(page);
        await page.keyboard.press('Enter');
        await label.waitFor();
        await page.keyboard.press('Control+a');
        await page.keyboard.type('Throwaway');
        await page.keyboard.press('Escape');
        await label.waitFor({ state: 'detached' });
        expect((await nodeInfo(page, 'join')).label, 'Escape cancels the rename').toBe('Configure IdP');
        expect(await marks(page)).toEqual(beforeRename);
        await until('focus back on the node', async () => (await focusedNodeId(page)) === 'join');

        await page.keyboard.press('Enter');
        await label.waitFor();
        await page.keyboard.press('Control+a');
        await page.keyboard.type('Set up IdP');
        await page.keyboard.press('Enter');
        await label.waitFor({ state: 'detached' });
        expect((await nodeInfo(page, 'join')).label).toBe('Set up IdP');
        expect(await undoDepth(page)).toBe(beforeRename.depth + 1);
        await until('focus back on the node after the rename', async () => (await focusedNodeId(page)) === 'join');

        // Delete asks; Keep keeps.
        const beforeDelete = await marks(page);
        const links = incidentEdges(SEED_GRAPH, 'join').length;
        await page.keyboard.press('Delete');
        const confirm = page.getByRole('alertdialog');
        await confirm.waitFor();
        expect(norm(await confirm.innerText()), 'the confirmation names the links that go too').toMatch(new RegExp(`\\b${links} links?\\b`));
        await confirm.getByRole('button', { name: 'Keep', exact: true }).click();
        await confirm.waitFor({ state: 'detached' });
        expect((await nodeIds(page)).includes('join'), 'Keep keeps the node').toBe(true);
        expect(await marks(page)).toEqual(beforeDelete);
        await until('focus back on the node after Keep', async () => (await focusedNodeId(page)) === 'join');

        // Backspace asks as well; Delete deletes the node and its links.
        await page.keyboard.press('Backspace');
        await confirm.waitFor();
        await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
        await confirm.waitFor({ state: 'detached' });
        await until('the node is gone', async () => !(await nodeIds(page)).includes('join'));
        expect(await edgeKeys(page), 'its links went with it').toEqual(['mail>ok', 'ok>home']);
        expect(await undoDepth(page)).toBe(beforeDelete.depth + 1);
        expect(await page.evaluate(() => document.activeElement?.closest('.flow-view') != null), 'focus stays in the map').toBe(true);
      });
    });

    it('Escape cancels a drag and connect mode; layers hand focus back when they close', async () => {
      await withPage(e2e, { motion }, async (page) => {
        await seedFlow(e2e, DOC2);
        await openFlowDoc(e2e, page, DOC2);
        await focusBlock(page, 'mail');
        const before = await marks(page);

        // A drag cancelled with Escape leaves bytes and undo depth alone.
        const cell = (await vacantCells(page))[0];
        if (!cell) throw new Error('no vacant cell');
        await dragNode(page, 'mail', cell, async () => {
          await page.locator('.flow-view [data-flow-canvas][data-dragging="true"]').waitFor();
          await page.keyboard.press('Escape');
        }, false);
        await page.mouse.up();
        await page.locator('.flow-view [data-flow-canvas]:not([data-dragging="true"])').first().waitFor();
        expect((await nodeInfo(page, 'mail')).x, 'the node is back on its cell').toBe(300);
        expect(await marks(page)).toEqual(before);

        // Connect mode, cancelled with Escape.
        await mapTool(page, 'Connect').click();
        await page.locator('.flow-view [data-flow-canvas][data-connecting="true"]').waitFor();
        await page.keyboard.press('Escape');
        await page.locator('.flow-view [data-flow-canvas]:not([data-connecting="true"])').first().waitFor();
        expect(await marks(page)).toEqual(before);

        // Source: Escape closes it and focus goes back to the Source button.
        const sourceButton = processToolbar(page).getByRole('button', { name: 'Source', exact: true });
        await sourceButton.click();
        await sourceRegion(page).waitFor();
        await page.keyboard.press('Escape');
        await sourceRegion(page).waitFor({ state: 'detached' });
        await waitForFocusIn(page, TOOLBAR_SELECTOR);
        expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe('Source');

        // Review: Discard hands focus back to the toolbar.
        await askChange(page, SUPPORT);
        await waitReview(page, 'ready');
        await reviewRegion(page).getByRole('button', { name: 'Discard', exact: true }).click();
        await waitReviewGone(page);
        await waitForFocusIn(page, TOOLBAR_SELECTOR);

        // Insert dialog: Cancel hands focus back to the document.
        await newEmptyLine(page);
        await page.keyboard.type('/flow');
        await page.getByRole('option', { name: /^Flow\b/ }).click();
        const dialog = chooser(page);
        await dialog.waitFor();
        await dialog.getByRole('button', { name: 'From steps', exact: true }).click();
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await dialog.waitFor({ state: 'detached' });
        await waitForFocusIn(page, '.ProseMirror');
        expect(await page.locator('.flow-placeholder').count()).toBe(0);
      });
    });
  });

  // -------------------------------------------------------------------------------------------
  // 5. Touch
  // -------------------------------------------------------------------------------------------

  describe('touch', () => {
    it('tap to select, tap Connect, tap the target', async () => {
      await withPage(e2e, { motion, viewport: PHONE, hasTouch: true }, async (page) => {
        await seedFlow(e2e, DOC2);
        await openFlowDoc(e2e, page, DOC2);
        const before = await undoDepth(page);

        await nodeGroup(page, 'join').tap();
        // The tap selects the node. (If the toolbar mounting shifts the layout under the finger, the
        // synthesized click lands on a toolbar button instead; Source would open.)
        await page.locator('.flow-view[data-focused="true"]').waitFor();
        const afterTap = await page.locator('.flow-view').first().getAttribute('data-flow-state');
        expect.soft(afterTap, 'a tap on a node must not trigger a toolbar button').toBe('view');
        if (afterTap !== 'view') {
          // Carry on from a sane state so the rest of the touch flow is still exercised.
          await sourceRegion(page).getByRole('button', { name: 'Cancel', exact: true }).tap();
          await sourceRegion(page).waitFor({ state: 'detached' });
          await nodeGroup(page, 'join').tap();
        }
        await until('the tapped node is selected', async () => (await nodeInfo(page, 'join')).selected);
        await page.locator('.flow-view[data-focused="true"]').waitFor();
        await mapTools(page).waitFor();

        await mapTool(page, 'Connect').tap();
        await page.locator('.flow-view [data-flow-canvas][data-connecting="true"]').waitFor();
        await nodeGroup(page, 'ok').tap();
        await edgeGroup(page, 'join>ok').waitFor();
        await page.locator('.flow-view [data-flow-canvas]:not([data-connecting="true"])').first().waitFor();
        expect(await undoDepth(page)).toBe(before + 1);

        const graph = await waitForSavedGraph(e2e, DOC2, (g) => g.edges.some((e) => e.from === 'join' && e.to === 'ok'));
        expect(graph.edges).toHaveLength(SEED_GRAPH.edges.length + 1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      });
    });
  });

  // -------------------------------------------------------------------------------------------
  // 7. Layout: no page overflow, selected node inside the viewport and not covered
  // -------------------------------------------------------------------------------------------

  describe.each([
    ['1440 x 960', DESKTOP],
    ['390 x 844', PHONE],
  ] as const)('layout at %s', (_name, viewport) => {
    it('map, toolbar, Source and review fit the window; the selected node is visible and uncovered', async () => {
      await withPage(e2e, { motion, viewport }, async (page) => {
        const fits = async (when: string): Promise<void> => {
          const report = await overflowReport(page);
          expect.soft(report.scrollWidth, `page overflow ${when}: ${JSON.stringify(report)}`).toBeLessThanOrEqual(report.innerWidth);
        };
        const selectedVisible = async (id: string, when: string): Promise<void> => {
          // A long document scrolls; what must hold is that the node can be brought fully into view.
          await nodeGroup(page, id).evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
          const v = await nodeVisibility(page, id);
          expect(v.inViewport, `node ${id} ${when} is inside the viewport: ${JSON.stringify(v.box)}`).toBe(true);
          expect(v.uncovered, `node ${id} ${when} is not covered (hit ${v.hit})`).toBe(true);
        };

        await seedFlow(e2e, DOC2);
        await openFlowDoc(e2e, page, DOC2);
        await fits('with the map open');

        await focusBlock(page, 'join');
        await fits('with the toolbar up');
        expect((await insideWindowWidth(page, TOOLBAR_SELECTOR)).ok, 'the Process map toolbar fits the window width').toBe(true);
        expect((await insideWindowWidth(page, '[role="toolbar"][aria-label="Map tools"]')).ok, 'the Map tools fit the window width').toBe(true);
        expect((await insideWindowWidth(page, '.flow-view')).ok, 'the block fits the window width').toBe(true);
        await selectedVisible('join', 'selected');

        // Source open.
        await processToolbar(page).getByRole('button', { name: 'Source', exact: true }).click();
        await sourceRegion(page).waitFor();
        await fits('with Source open');
        expect((await insideWindowWidth(page, 'section[aria-label="Diagram source"]')).ok, 'the Source panel fits the window width').toBe(true);
        await sourceRegion(page).getByRole('button', { name: 'Cancel', exact: true }).click();
        await sourceRegion(page).waitFor({ state: 'detached' });
        await selectedVisible('join', 'after Source closed');

        // Review open.
        await askChange(page, RETRY);
        await waitReview(page, 'ready');
        await fits('with the review open');
        expect((await insideWindowWidth(page, '[data-review]')).ok, 'the review fits the window width').toBe(true);
        await reviewRegion(page).getByRole('button', { name: 'Discard', exact: true }).click();
        await waitReviewGone(page);
        await fits('after the review closed');
        await focusBlock(page, 'mail');
        await selectedVisible('mail', 'selected again');
      });
    });
  });
});

// ---------------------------------------------------------------------------------------------
// The motion gate's last word: the two runs agree
// ---------------------------------------------------------------------------------------------

describe('motion parity: reduce matches no-preference once animations have finished', () => {
  it.each(['ready', 'accepted', 'final'] as const)('checkpoint "%s": geometry, accessible names, text counts, bytes and undo depth', (checkpoint) => {
    const a = captured['no-preference'][checkpoint];
    const b = captured.reduce[checkpoint];
    expect(a, `no-preference run recorded "${checkpoint}"`).toBeDefined();
    expect(b, `reduce run recorded "${checkpoint}"`).toBeDefined();
    if (!a || !b) return;
    expect(b.paths, 'path d attributes').toEqual(a.paths);
    expect(b.transforms, 'node transforms').toEqual(a.transforms);
    expect(b.texts, 'svg text').toEqual(a.texts);
    expect({ nodes: b.nodes, edges: b.edges }, 'text and element counts').toEqual({ nodes: a.nodes, edges: a.edges });
    expect(b.aria, 'accessible names (aria snapshot)').toBe(a.aria);
    expect(b.sources, 'saved bytes').toEqual(a.sources);
    expect(b.undo, 'undo depth').toBe(a.undo);
    if ('diff' in a && 'diff' in b) expect(b.diff, 'diff counts').toBe(a.diff);
  });
});

// ---------------------------------------------------------------------------------------------
// AI timeout: short test timeouts need a server of their own (the shared harness cannot set them)
// ---------------------------------------------------------------------------------------------

describe('AI timeout', () => {
  let server: FlowServer;
  let fake: FakeAiAdapter;

  beforeAll(async () => {
    fake = new FakeAiAdapter({ chunkDelayMs: 5 });
    server = await startFlowServer({ ai: fake, aiTuning: { timeouts: { firstByteMs: 700, idleMs: 700, totalMs: 1500 } } });
    await rememberBaselines(server);
  });
  afterAll(async () => {
    await server?.close();
  });

  it('timeout: the review fails with a message and Retry, and the map is untouched', async () => {
    await withPage(server, { motion: 'no-preference' }, async (page) => {
      await seedFlow(server, DOC2);
      await openFlowDoc(server, page, DOC2);
      await focusBlock(page);
      const before = await marks(page);

      await askChange(page, TIMEOUT);
      await waitReview(page, 'failed', 30_000);
      const region = reviewRegion(page);
      const alert = region.getByRole('alert');
      await alert.waitFor();
      expect(norm(await alert.innerText()).length, 'the timeout is explained').toBeGreaterThan(0);
      await region.getByRole('button', { name: 'Retry', exact: true }).waitFor();
      expect(await marks(page)).toEqual(before);
      await region.getByRole('button', { name: 'Discard', exact: true }).click();
      await waitReviewGone(page);
      expect(await marks(page)).toEqual(before);
      await until('the fake to be idle', () => fake.active === 0, 5000);
    });
  });
});


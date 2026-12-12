# Progress 7.5b (issue #23)

- shared contracts (flow edit.ts, AI flow request schemas, port feature type, web flow props/commit/motion/SceneSvg, FlowView shell, stopEvent, test:flow-editor wiring): d1e4660
- source slice (SourcePanel, sourceDraft + 11 tests): 47e0d2b
- edit tests (124) + edit.ts fixes: b382cbe
- insert slice (/flow row on empty root line, mapped placeholder, chooser, From steps, 48 tests): 93ebf87
- review slice (FlowReview, controller + 36 tests): ba1a5fa
- server AI slice (flow branch, envelope cap, validateFlowOutput, fake fixtures; server 614/614): 7269db2
- canvas slice (FlowCanvas, gesture reducer + 53 tests): 1f8b0ee
- integration fixes (toolbars below map, narrow shell, reduced-motion rule): 72ede36
- flow-editor e2e suite, 49/49 under reduce and no-preference (npm run test:flow-editor exit 0, log scratchpad/fe-1.log): 78ead05
- gate at 78ead05: npm run typecheck exit 0; npm test exit 0 (1,997: contracts 79, flow 509, markdown 312, server 614, web 483); npm run verify exit 0 (all suites PASS, flow-editor 81 s)

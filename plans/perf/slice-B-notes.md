# Slice B notes (outline + F34)

F34 done: thumbnails now follow AnnotatedImage's plan (thumb.ts planThumb): plain only with no layer, composite (compose at 106 css px x dpr) when a layer exists, nothing while loading or on any failure. Follows useEditVersion. IntersectionObserver gate so only rows near the rail viewport plan/compose.
F02 done: outlineModel.updateOutline: unchanged doc = no work; docChanged with steps that cannot touch heading/image = map positions only; else one headingsOf walk. Selection-only never calls headingsOf.
F03 done: rows keyed by model id (prefix/suffix/in-place matching), pos kept out of rows in a positions array; jump resolves the position at click time.
F04 done: cached heading tops in scroller content coordinates, binary search (activeIndex) on scroll; remeasure only on invalidate (resize, rows change, ResizeObserver on scroller + editor dom, fonts loaded).
F05 done: scroll/resize/RO/transaction listeners bound once per editor (useOutline effect deps [editor, scrollRef]).
F06 done: narrow layout mounts the data hook only inside the popover body (HeaderMenu renders children only when open); closed popover = no subscription, no walk, no measure.
F07 done: OutlineItem memo, stable jump/onJump, useMediaQuery with stable subscribe + cached MediaQueryList. Active change re-renders only the two rows.
N7 done: covered by F02/F03/F05 above (same finding); keyed by id not index+text.
Tests: outlineModel.test.ts (ids stable above/inside edits, no walk on selection-only/paragraph edits, randomized 400-edit equivalence vs headingsOf), thumb.test.ts (planThumb fail-closed, masked pixels opaque via @napi-rs/canvas at dpr 1 and 2), headings.test.ts (binary search == old linear scan, ascending).
Flags for lead: motion.e2e-suite.ts:553 `thumbs.count()` is read once, not polled; thumbnails now appear after the image list resolves (placeholder span first), so wrap it in expect.poll. annotate/AnnotatedImage.planFor is not exported, so thumb.ts planThumb mirrors it (exporting it would let the two share one function).
Other tsc errors seen (not mine): Editor.tsx(64) SlashOptions.hover missing, codeLanguage.ts(61) StepMap.ranges (slice A).

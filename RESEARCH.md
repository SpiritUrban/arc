# Research log

Baseline 64893ba (0.15.0). See [measurements](BENCHMARKS.md) and [decisions](DECISIONS.md).

## 1. List updates

Workspace user search filters existing records. Order revalidation can supply new objects with the same values. Hypothesis — avoid manufacturing a pair and copying a row record per retained item.

The first prototype stored keys and reread the input. It reduced stable update time in a pilot but could read an accessor twice. The retained variant snapshots values once. It still builds a map and walks the DOM order. Stable records require fewer temporary objects in source. Timing ranges overlap. Fresh records remain expensive. Replacing Reflect.ownKeys with Object.keys would silently miss symbol and non-enumerable changes. No evidence yet for a new public comparator.

## 2. Failed construction

A malformed dependency after a valid source threw ARC-WEB-202 after attaching a child. In the regression test 100 failures left 100 links. Each retained the failed computation. After prevalidation the count is zero. The heap experiment amplifies an exceptional path. It says nothing about typical successful construction throughput.

## 3. Agent effort and end-to-end checks

The [historical field experiment](docs/workspace-comparison.md) already tested sharing order form markup. Reuse that finding. The four entry files linked in ARCHITECTURE.md total 684 lines and 26,728 bytes at baseline. This excludes imported helpers such as fields.tsx. It measures a possible reading set, neither required context nor tokens consumed. A short navigation path is a hypothesis for lowering discovery cost.

The current browser comparison found fewer JS bytes and slower median readiness for ARC. The harness includes automation waits, separate server implementations and different build pipelines. Isolate module loading, compile, initial queries and DOM work before choosing a remedy.

## 4. Graph compilation and startup measurement

Inspection of startWeb found compilation during application startup and again through mount. Before changing validation ownership, we measured the compiler on Workspace web roots. Edge deduplication scanned prior edges for each insertion. Two local index prototypes substantially reduced high fan-out cost. Workspace saved less than a millisecond per compile in Node. Retain independent mount validation until profiling demonstrates a reason to change it.

The previous readiness comparison included browser automation. Measuring DOM content independently changed the observed ranking and the old gap did not repeat. Treat the original result as a harness observation. The seven ARC scripts finished downloading later than React's single script in this run. Test the initial route loading waterfall before changing bundling.

## 5. Paired startup and fairness

The historical 33% penalty compared automation completion on two different applications. Repeating the test is warranted because the previous order was fixed and the marker did not isolate rendering. Alternating fresh Chromium contexts and separately tracing the renderer did not reproduce a stable penalty. See [startup data](BENCHMARKS.md). The default ARC application uses split unminified modules, stock availability, an extra read and telemetry. React serves a minified bundle and omits this panel. Script response time, background parsing, DOM availability and first paint give different rankings. Do not attribute the whole difference to the frameworks.

## 6. Clean-context pilot and architectural alternatives

The [stock counter](benchmarks/lab/README.md) compares three independent implementations and two architectural prototypes. In one sequence per stack, ARC required more source discovery. Its cleanup API caused a failed first attempt. The React failure was confounded by repository JSX configuration. Vanilla passed first each time. No token or overall productivity advantage is established.

At 200 rows ARC updated one row faster than the submitted React implementation, but mounted more slowly and retained more JS heap than any rival tested. A sparse command without subscriptions was competitive with handwritten DOM. Full replay made a sequence easy to inspect but updates were expensive. See [alternative designs](ARCHITECTURE.md).

## 7. Can a failing behavior be smaller than its implementation?

Instead of asking an agent to reconstruct the reactive graph, generate a minimal interaction reproducing an observable contract violation. Breadth-first exploration of the bounded counter model yielded the same two-click witness for a seeded failure in every stack. This uses established state exploration techniques. The proposed ARC contribution is to attach a short, stack-independent reproduction to a domain trace. That integration and its effect on repair time are untested.

An unrelated real defect emerged when replaying in a blank Chromium page. Creating a trace threw before the click handler because the UUID helper was absent. The regression test failed on the previous code. The new path uses random bytes when the helper is unavailable and preserves UUID v4 formatting expected by the server. This fallback covers ARC trace IDs only.

## 8. Minimal execution on Workspace cart

The [predeclared gates](benchmarks/cart/PROTOCOL.md) passed for a fixed-catalog optimistic cart extension. Generated JSX and manual DOM with the same build-time limits produced identical bundles. The unmodified application still needs a shared browser runtime for its other views. Substituting just its cart rows increased JS bytes and gave inconsistent startup results. Keep both the negative integration result and the isolated gain.

A real read-back race invalidated the first session design. An answer may reflect a committed edit before its write acknowledgement. Applying the pending delta again showed three units instead of two. The experimental fix stores only the newest read per owner until the outstanding write settles, then reconciles revisions before replaying queued intents. This delays some external updates. The existing Workspace serializes edits differently.

## 9. What a counterexample must remember

A state key based on owner, quantities and a delayed read erased retry history. A seeded failure escaped. Adding bounded failure counts restored detection within the tested grammar. Separately varying acknowledgement timing found two additional defects. [Real replay](benchmarks/cart/replay.mjs) attaches resource spans and operation trace IDs to the stale-read witness. A small operation map helped two agents skip a file, but all six repairs passed their initial grader on the first attempt. The exploratory held-out check exposed a faulty content-equality heuristic. [Methods and limitations](benchmarks/cart/README.md)

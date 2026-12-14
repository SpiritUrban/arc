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

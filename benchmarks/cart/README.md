# Cart execution study

[Protocol](PROTOCOL.md) · [Raw samples](samples.csv) · [Repair runs](repairs.csv)

Use Node 24.19.0 with the dependencies and Chromium from the [parity setup](../../tests/workspace-parity/README.md). Run from the repository root.

```sh
node --conditions=arc-source --import tsx benchmarks/cart/trial.mjs
node --conditions=arc-source --import tsx benchmarks/cart/run.mjs --measure
node --conditions=arc-source --import tsx benchmarks/cart/run.mjs --workspace
node benchmarks/cart/cold.mjs
```

## What actually runs

The stable Workspace at eb37c4f blocks overlapping edits. Two complementary experiments avoid equating it with an optimistic client.

1. [Full Workspace](workspace.mjs) copies the application to temporary sibling directories, builds and serves both with real ARC HTTP and browser routing. The baseline is unchanged. The hybrid replaces only the product list with [a delegated view](workspace-rows.mjs) subscribed to rows and busy state. It keeps the production client, authorization, error handling and checkout. Chromium adds and removes an item, navigates away and back, then checks out and opens the order on the final round.
2. [Optimistic extension](accept.mjs) compares four renderers under the same [session](session.mjs). Each drives actual Workspace operations through a Playwright binding to [internalTransport](host.mjs) and a fresh in-memory application. The driver controls failed requests and response order. It asserts per-owner concurrency, queued edits, failed write rollback, focus, stale reads, checkout retry after losing a committed response, stock and receipt propagation, external revision conflict, insufficient stock, disposal with a pending response and remount. Each passed with 32 correlated server operations. Selection and invalidation are invoked by the driver. The isolated slice does not run the full router, query cache or Stand telemetry.

ARC projects each field from row and summary signals. Manual DOM uses one delegated listener and compares field values. Projected DOM adds build-time substitution of the imported quantity limits. Generated DOM also interprets the same [row JSX](row.jsx) as ARC at build time using named field tokens. The [compiler](build.mjs) emits static markup and guarded assignments. Manual and generated paths share the footer, DOM shell and event dispatcher. Only the row is generated. This is a closed experiment with two stable SKUs per mount. It does not compile arbitrary JSX, dynamic product membership, closures or computed keys.

## Results in Chromium 159

Twelve fresh pages per implementation after one warmup, rotating order. Medians with interquartile ranges in milliseconds. Build includes esbuild and code generation in a warm process. Startup spans driver attachment, intercepted navigation, script injection and the first real read. It includes automation overhead. A click includes focusing the button. Optimistic timing ends at the first microtask with the correct total, confirmation at observed pending-state clearance with a DOM check. Each page alternates 12 add/remove actions. These are DOM timings before paint.

| Implementation | JS bytes | Build | Startup | Optimistic | Confirmation |
| --- | ---: | ---: | ---: | ---: | ---: |
| ARC | 34870 | 15.46 [14.98,15.86] | 61.15 [59.29,62.34] | 1.16 [0.99,1.19] | 3.34 [3.25,3.50] |
| Manual | 9189 | 8.68 [8.07,9.26] | 53.75 [52.36,59.34] | 0.73 [0.69,1.03] | 3.10 [2.92,3.29] |
| Projected | 5209 | 9.68 [8.46,10.23] | 53.97 [51.37,56.84] | 1.05 [1.02,1.08] | 3.24 [3.16,3.46] |
| Generated | 5209 | 9.56 [9.09,10.45] | 53.29 [50.94,53.78] | 1.03 [0.89,1.05] | 3.26 [3.18,3.43] |

Renderer isolation uses a captured empty cart and actual stock, with 60 independent simultaneous mounts per page after warmup. Heap is V8 used JS after forced GC relative to the pre-mount sample. Native DOM memory is excluded. Allocation is a separate sampled estimate across mount and disposal, including collected objects. MutationObserver counts are records per click through confirmation, including redundant attributes.

| Implementation | Mount ms | Mounted heap B | Sampled allocation B | Post-dispose delta B | DOM records |
| --- | ---: | ---: | ---: | ---: | ---: |
| ARC | 0.480 [0.476,0.483] | 17001 [17001,17025] | 90480 [89149,91792] | 40 | 23.5 |
| Manual | 0.085 [0.085,0.088] | 1834 [1834,1834] | 4481 [3985,4781] | 2 | 6 |
| Projected | 0.087 [0.083,0.088] | 1822 [1822,1822] | 4089 [3997,4396] | 2 | 6 |
| Generated | 0.086 [0.085,0.087] | 1822 [1822,1822] | 4330 [3867,4552] | 2 | 6 |

The generated variant passed the protocol gates. Projected and generated bundles were byte-identical. Their timing differences illustrate measurement noise. The 3980-byte decrease from manual to projected comes from narrowing the contract import. The 625 bytes of generated source are included in bundling. The shared build script adds 3854 source bytes, the manual renderer 775, shared DOM shell 1987, ARC renderer 1655 and shared row 674. Generation trades a handwritten row for a restricted compiler, slot naming and markup constraints. No maintenance advantage is established.

Four fresh Node processes per stack including tsx startup and shared compiler imports took 161–172 ms for ARC, 153–166 manual, 154–164 projected and 153–158 generated. Filesystem caches were warm.

### Full application countercheck

Six alternating rounds after one warmup. Baseline cart readiness was 122.85 ms median [119.4–125.7 range], hybrid 125.85 [120.4–148.5]. An earlier run favored the hybrid, so there is no stable readiness win. The marker requires a populated quantity and enabled button. Initial decoded JS rose from 175179 to 176651 bytes. Four warm rebuilds took 115–139 vs 109–174 ms. Native row handling duplicates markup, adds lifecycle work and bypasses ARC per-button binding events. Keep this hybrid out of production.

## Behavioral evidence

[Exploration](explore.mjs) enumerates schedules through depth five over two owners, with one deferred read, successful or rejected writes and selection changes. An independent unit-count oracle checks visible totals. Shortest paths hold within this grammar. Separate overlap tests delay a write acknowledgement and exercise a queued intent, read-back, failure and a later external change.

| Seeded defect | First witness |
| --- | --- |
| Accept older revisions | read, save, deliver |
| Drop subsequent edits on rollback | start, queue, reject |
| Keep rejected input | reject |
| Count a pending edit twice | start, queue, readBack |
| Suppress confirmation after two errors | reject, reject, save |

All 1364 prefixes and the initial 216-prefix reduction missed the two overlapping-write defects. The reduction also missed the retry defect by collapsing states with different failure histories. Reject that reduction. Tracking consecutive rejections capped at two per owner gives 496 prefixes and reproduces all three failures reachable by this grammar. The overlap checks detect the other two. This is mutation coverage on five cases, without a completeness guarantee.

[Replay](replay.mjs) executes the stale-read witness on real Workspace operations with a controlled delay. A JSON counterexample links delivery order, expected and observed totals, operation IDs, server trace IDs, resource spans and declared update targets. The mutant showed zero instead of one and the corrected client showed one. Declared targets describe the production model, not observed cache writes in the isolated renderer.

### Repair pilot

Use trial.mjs with --prepare or --prepare-overlap to create disposable copies. Assign one clean context per directory. Allow only the case and implementation files. Keep check.mjs and grader.mjs opaque. Ask each agent to preserve rollback, optimistic behavior and owner isolation, run node check.mjs after editing and record millisecond timestamps around its session. In round two explicitly require newer external edits to survive. The first task predates the read-back fix. The generator reconstructs that earlier defect combination. Formatting changed since the pilot.

Six fresh contexts used the same inherited model settings, three minutes and five checks each. Directories were separate on a shared host. Assignment was not randomized. The compact [card](card.mjs) is 751 JSON bytes versus 479464 for the Workspace IR. It projects four operations, resources, effects and declared updates. A handwritten map points to the three experimental modules. Its information is incomplete by design.

| Evidence | Stale read elapsed / checks | Overlap elapsed / checks | Files inspected per task | Overlap held-out |
| --- | ---: | ---: | ---: | --- |
| Ordinary failure | 8.90 s / 1 | 25.41 s / 2 | 4 | Failed |
| Witness | 10.30 s / 1 | 14.22 s / 1 | 4 | Passed |
| Witness and card | 9.10 s / 1 | 13.56 s / 1 | 3 | Passed |

All six passed their visible grader first try. The ordinary overlap agent voluntarily revised its passing solution. First-check times for that task were 11.65, 11.78 and 11.29 seconds. End time includes tool overhead and self-review. Files read are self-reported including case.json. Token counts were unavailable. The card increased case bytes. No prior task measured equal contexts on vanilla, ARC and React for these repairs.

After seeing the ordinary repair infer acknowledgement from matching entire carts, we added a separate check with another SKU changed before the reply. That repair double-counted paper transiently. The other two held the newest snapshot until acknowledgement and passed. This was exploratory, devised after inspection. All first-round repairs retained the unrelated pre-existing overlap defect. Do not infer causal productivity gains from these six sessions.

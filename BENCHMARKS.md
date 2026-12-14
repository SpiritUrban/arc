# Local measurements, 2026-12-14

Node 24.19.0, Intel i5-2500, Linux. Baseline 64893ba against local changes. Run npm ci first. Reproduce without modifying the working tree using a temporary baseline with the same harness and installed dependencies.

```sh
set -eu
base=$(mktemp -d)
git archive 64893ba framework/src package.json | tar -x -C "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
mkdir "$base/benchmarks"
cp benchmarks/invalid-derive.ts benchmarks/lists.ts "$base/benchmarks/"
for dir in "$base" . . "$base" "$base" .; do
  echo "$dir"
  node --expose-gc --import tsx "$dir/benchmarks/invalid-derive.ts"
  node --import tsx "$dir/benchmarks/lists.ts"
done
```

## Linkedom directory

Milliseconds, median of three process medians per ARC version. Vanilla uses the three current runs. Each process runs vanilla first, then ARC. Each has three warmups and eleven samples. Mount includes application setup. Updates average 40 alternating transitions per sample over 1,000 users. Stable copies the array, edit replaces one user, fresh replaces every object with an equal record, filter removes and restores ten users. Assertions check text, first row identity and teardown outside timing.

| Variant | Mount | Stable | Edit | Fresh | Filter |
| --- | ---: | ---: | ---: | ---: | ---: |
| Native DOM API in Linkedom | 3.243 | 0.172 | 0.156 | 0.154 | 0.175 |
| ARC baseline | 5.543 | 0.229 | 0.245 | 2.055 | 0.240 |
| ARC local | 5.966 | 0.214 | 0.233 | 2.240 | 0.227 |

Stable ranges overlap (0.220–0.239 vs 0.181–0.257). Mount and fresh medians worsened. No reliable general speedup. The concrete saving on a stable update is eliminating 1,000 pair arrays and 1,000 row copies in source in exchange for one additional outer array. Actual VM allocations were not counted. Vanilla specializes equality to one string and assumes valid keys. ARC also manages scopes, subscriptions and arbitrary record fields. Neither measures layout or paint.

## Failure retention

After 500 warmups and forced GC, attempt 10,000 invalid derived definitions against a live source and collect again. Baseline added 10,000 children each run and retained 9,824,688–9,840,080 additional heap bytes. Local added zero children with heap deltas of −1,440 to +1,472 bytes. Use the exact link count for regression tests. GC deltas are noisy.

## Chromium Workspace

Follow [parity setup](tests/workspace-parity/README.md), then run `npm --prefix tests/workspace-parity run benchmark`. Chromium 159.0.8154.6, local servers, zero injected delay, two warmups and ten new contexts per stack. One final run, ARC first. Readiness includes visible user and empty order history. Submit ends at the new row.

| Stack | Ready median / p90 ms | Submit median / p90 ms | Initial decoded JS bytes | Scripts |
| --- | ---: | ---: | ---: | ---: |
| ARC | 299.7 / 370.4 | 33.6 / 45.8 | 186751 | 7 |
| React | 225.5 / 239.9 | 35.55 / 37.5 | 375792 | 1 |

These are application measurements. ARC updates from the write response and React rereads the list. The full examples differ in scope. Tracked ts, tsx, js and mjs files total 83,348 bytes for ARC Workspace and 37,011 for React Workspace. Reproduce with `git ls-files examples/workspace | grep -E '\.(tsx?|m?js)$' | xargs wc -lc` and repeat for examples/react-workspace. Avoid using these totals to infer productivity.

## Graph compilation after 2ec9ca5

Run `node --conditions=arc-source --import tsx benchmarks/graph.ts`. For the scan baseline use the same script with the compiler from 2ec9ca5 in a separate checkout. Node 24.19.0, median milliseconds per compile over 15 batches after five warmups. The first row uses the actual Workspace web roots after page discovery. Synthetic derived nodes each reference the same state twice to exercise duplicate detection. Hashes cover serialized IR including order.

| Graph | Scan | JSON tuple set | Length-prefixed key set | IR SHA-256 prefix |
| --- | ---: | ---: | ---: | --- |
| Workspace, 229 nodes and 523 edges | 1.2798 | 0.9025 | 0.7741 | 86ecac56618af14e |
| 10 outgoing edges | 0.0124 | 0.0233 | 0.0240 | 5f710a3b24ccd0c6 |
| 1,000 outgoing edges | 11.1716 | 1.8956 | 1.9077 | d3804c735174e595 |
| 3,000 outgoing edges | 93.2901 | 6.2697 | 6.0850 | 68a6a76cd4a79b1b |

One process per variant. All hashes matched. The index costs extra temporary memory proportional to unique edges. Small graphs regressed by about 11 microseconds. This measures compilation only and excludes page discovery, resource activation and DOM work.

## Separating DOM availability from automation

Repeat the Chromium command above with the updated comparison spec. The same two warmups and ten contexts per stack yielded these navigation-relative median / p90 times in milliseconds.

| Stack | Last observed JS response | Initial DOM | Playwright confirmation |
| --- | ---: | ---: | ---: |
| ARC | 48.35 / 55.70 | 144.35 / 151.40 | 230.60 / 240.60 |
| React | 21.30 / 25.00 | 167.70 / 180.90 | 230.35 / 235.80 |

The in-page observer disconnects when both the Demo User button and empty order heading have the expected text. Playwright separately verifies visibility. Neither timestamp measures paint. ARC initial decoded JS was 186,892 bytes (+141 versus the earlier run). React remained at 375,792. This run does not isolate the compiler change. The earlier readiness gap failed to reproduce.

## Paired startup study at 350fe04 plus local changes

Follow [parity setup](tests/workspace-parity/README.md). Run from the repository root.

```sh
(cd tests/workspace-parity && ./node_modules/.bin/playwright test -c startup.config.mjs)
```

The test builds both apps, starts ordinary local servers without Stand, and writes samples.json and one raw Chrome trace per stack to the Playwright results directory. Copy them before the next Playwright run. Load the trace JSON in Chromium DevTools Performance. The diagnostic probes depend on generated names and check that they fired.

Each mode discards two warmups per variant. Fresh browser contexts share one Chromium process. Plain runs alternate ARC and React order across ten rounds. Times start at navigation. JS end is the last script response, including discovery delays. API milestones cover user and order list resources. DOM is a mutation observation of the sample user and empty history. Frame is the second animation callback after that observation. FCP measures first content and may precede the data. None measures the latency of a real user's first interaction.

Diagnostic modes use four rounds each. Trace times cover the renderer from HTML parsing through the frame mark. Main-thread durations union overlapping events within each category. Execution includes module evaluation, script evaluation, callbacks and microtasks. Background parser time sums parsing events across workers. Separate intercepted probe runs wrap browser methods and ARC internals. Setup, validation, computations and creation overlap. Never add these columns or subtract them from plain navigation results. Tiny timings are constrained by clock precision. React internals were not instrumented.

The original entry-only preload prototype improved the paired median DOM time by 9.7 ms in ten comparisons. A repeat with emitted HTML and the hint removed for controls improved the paired median by 3.2 ms while median FCP regressed 4 ms. Resource timing showed that direct imports were still discovered late. This motivated a three-way comparison.

### Final measurements

[Individual navigation and trace samples](benchmarks/lab/startup.csv), Chromium 159.0.8154.6, Node 24.19.0. Median milliseconds. The ordinary server comparison ran without Playwright request interception. The default build pipelines and visible features differ.

| Ordinary load | Decoded JS bytes | JS end | Shared API first start / last end | DOM | Frame | FCP |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ARC | 187277 | 23.80 | 66.00 / 71.85 | 140.20 | 156.20 | 160 |
| React | 375792 | 17.60 | 144.20 / 148.60 | 159.50 | 177.45 | 160 |

| Trace | Background parse | Main compile | Module evaluation | Execution | Style and layout | Paint stages |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ARC | 9.03 | 0.17 | 28.22 | 77.10 | 36.77 | 4.25 |
| React | 20.17 | 0.06 | 48.83 | 100.43 | 22.64 | 2.89 |

ARC probe medians were 7.65 ms for application start and 19.15 ms for mount, including 8.25 ms across nine mount validations. User, stock and order panel mounts took 3.55, 0.50 and 4.15 ms inclusive. Dependency registration measured 161 child links in 0.25 ms and 69 listener registrations in 0.10 ms. The 82 initial derived computations took 0.85 ms and 61 subsequent evaluations 0.65 ms. ARC made 401 selected DOM creation calls in 1.50 ms versus React's 103 in 1.25 ms. Event registrations were 30 in 0.15 ms versus 166 in 0.55 ms. Counts include fragments and text nodes. The probes cover calls through the wrapped APIs only.

### Causal test of module discovery

Twelve rounds per network condition, rotating and reversing the order of three variants of the same ARC build. Playwright intercepted the document equally for all variants and removed all, some or none of its hints. Applied CDP latency to the browser with unlimited throughput. Interception changes timings, so compare within the same mode. All variants fetched the same seven scripts and 187,277 decoded JS bytes.

| Added latency | HTML hints | JS end | DOM | Frame | FCP |
| --- | --- | ---: | ---: | ---: | ---: |
| 0 | None | 57.00 | 153.90 | 177.05 | 168 |
| 0 | Entry | 52.15 | 152.05 | 176.00 | 170 |
| 0 | Entry and direct static imports | 30.75 | 146.20 | 163.40 | 164 |
| 30 ms | None | 165.55 | 265.75 | 290.70 | 276 |
| 30 ms | Entry | 136.25 | 236.15 | 257.10 | 248 |
| 30 ms | Entry and direct static imports | 83.70 | 196.55 | 219.15 | 200 |

With direct imports the paired DOM improvement over no hints was 8.95 ms locally (11/12 faster) and 68.90 ms with added latency (12/12 faster). The first delayed control discovered the page at 96 ms and four imports around 132 ms. The complete hints started them at 13–14 ms. The main script also finished later in that sample. Test congestion on constrained connections before assuming an improvement for every route.

[Independent development trial, behavior exploration and rendering comparisons](benchmarks/lab/README.md)

## Cycle 3, baseline eb37c4f

[Cart study and commands](benchmarks/cart/README.md) · [48 browser samples](benchmarks/cart/samples.csv) · [Six independent repairs](benchmarks/cart/repairs.csv)

On the matched two-SKU extension, median isolated mount was 0.480 ms for ARC projections, 0.085 ms for manual DOM and 0.086 ms for generated writes. Mounted JS heap was 17001, 1834 and 1822 bytes per instance respectively. The full application check went in a different direction. Replacing the cart list alone added 1472 decoded JS bytes and did not consistently improve readiness. No production change.

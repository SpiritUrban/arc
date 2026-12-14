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

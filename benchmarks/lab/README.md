# Stock counter experiment

This is an isolated slice of Workspace cart quantity editing. No persistence, async writes, dynamic products or routing. Never compare its bundle directly to the complete Workspace.

## Reproduction

Install the root, React example and parity dependencies as in [the parity guide](../../tests/workspace-parity/README.md). From the root run

```sh
for stack in vanilla arc react commands journal; do
  node benchmarks/lab/check.mjs "$stack" 5
done
node benchmarks/lab/browser.mjs
```

The browser runner uses installed Playwright and esbuild. It fails on a missing DOM commit or unexpected behavioral result. The checker bundles trusted local experiments only.

## Independent development trial

[TASK.md](TASK.md) and [check.mjs](check.mjs) were written before the three agents started. Assignment was one fresh context per stack, no inherited conversation, same default model and reasoning settings, five minutes and ten checker runs each. Each implemented the five tasks in order with access to the same tests. Agents were instructed to avoid other solutions. They shared a filesystem, so isolation depended on following instructions. There was no cross-agent feedback. Learning within each sequence is intentional.

For replication, distribute a separate checkout per stack with the other lab solutions and results removed. Delete the assigned app.jsx in that disposable checkout and initialize policy.js with only

```js
export const decrement = (quantity) => Math.min(0, quantity - 1);
```

Use a new log path per trial. Substitute the assigned stack and step in
`TRIAL_LOG=/tmp/run.jsonl node benchmarks/lab/check.mjs STACK STEP`.
Capture session start and finish externally as well as checker timestamps. Keep failures. Do not include this report in agent context.

### Observations from one trial per stack

| Stack | First passes out of 5 | Checker attempts | First to last check start | Reported files read | Files changed | Final bytes, app and policy |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Vanilla | 5 | 5 | 24.2 s | 6 | 2 | 1641 |
| ARC | 4 | 6 | 32.5 s | 11 | 2 | 1542 |
| React | 4 | 6 | 26.9 s | 6 | 2 | 1515 |

[Raw checker events](trial.jsonl) record start timestamps, including failed attempts. The intervals omit initial implementation and final verification. Actual input and output tokens, whole-task time, read volume and model compute usage were unavailable. Read counts come from agent reports including partial document reads and logs. ARC inspected five framework files and tried one nonexistent path. The total is not a minimum context requirement.

ARC's first cleanup returned the mount handle instead of its unmount method. React needed an explicit JSX source pragma in the ARC repository. That failure is a tooling confound. Exclude it from claims about React API usability. No later checker regressions were observed. The checker exercises the supplied defect through a new remove control, so this is a combined diagnosis and integration task. The agents could see the faulty expression from the start.

Maintenance review, qualitative only. All retain one pure quantity policy. Vanilla distributes reset across row listeners. ARC centralizes the total but requires explicit dependency wiring. React derives totals from one array and rebuilds that array per change. The small source differences do not justify ranking productivity.

## Browser comparison

Chromium 159, production defines and minification for every stack. Five fresh pages per size and implementation with rotating order, one warmup mount and workload per page, median of page results. The browser uses localhost for performance. Bundle evaluation precedes measurement. Reported times end at MutationObserver delivery, before paint. Each page averages 100 alternating add/remove clicks on one row. Reset follows two active rows. Retained bytes are the change in V8 used heap after forced GC around mount, excluding native DOM memory. Small values are noisy.

| Implementation | Minified JS bytes | Mount ms 10 / 200 | One update ms 10 / 200 | Mounted JS bytes 10 / 200 |
| --- | ---: | ---: | ---: | ---: |
| Vanilla | 1308 | 0.4 / 3.2 | 0.026 / 0.028 | 10912 / 65260 |
| ARC | 27322 | 2.1 / 27.0 | 0.063 / 0.071 | 61436 / 797628 |
| React | 195014 | 1.1 / 6.5 | 0.137 / 0.788 | 15868 / 228580 |
| Commands | 1678 | 0.4 / 3.6 | 0.031 / 0.036 | 3524 / 56584 |
| Journal | 1646 | 0.4 / 3.9 | 0.065 / 0.624 | 3520 / 58380 |

At 200 rows the sparse reset was below timer resolution for commands, versus 1.9 ms for vanilla. The prototypes share markup generation and one delegated listener. Differences against agent solutions include renderer choices. The journal also rewrites the full projection. Its result cannot isolate replay cost. The ARC total still reads all quantities.

## An executable behavioral contract

Instead of giving an agent implementation files, supply a failing interaction and expected observable changes. The browser runner independently models quantities, disabled controls and totals. It traverses 12 states and 45 enabled transitions for stocks [3, 0, 2], remounting and replaying one shortest prefix per state. Each of five clean builds passed. A build-only mutation makes removing the last item fail at stock two. Every mutant produced the same shortest witness, add then remove on row index 2. The original acceptance sequence never removes from that row.

This is bounded model checking with a task-specific oracle. It cannot find defects that require different histories leading to the same quantities, inaccessible controls or arbitrary stock values. It does not establish reduced AI repair time. A next experiment should compare a witness against a full trace in blinded repair sessions.

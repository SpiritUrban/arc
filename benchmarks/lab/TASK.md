# Stock counter trial

Use only your assigned directory. Create app.jsx exporting mount(target, products), returning a cleanup function. Each product has a unique string id, label and integer stock >= 0. Products are immutable. Use your assigned browser stack for rendering and updates. No dependencies beyond that stack. React uses react and react-dom/client. ARC uses @arc/framework/web and its JSX runtime. Vanilla uses DOM APIs. JSX transform is automatic. Run node benchmarks/lab/check.mjs STACK after each step, fixing failures before continuing. Keep the five steps cumulative. Report inspected files, runs, errors and elapsed time. Do not look at other solutions.

1. Create the counter. Render one [data-row] per product in order with data-row equal to its id. Each contains a [data-label] with exact text, a button[data-add] and an [data-qty] number initially zero. Clicking adds one. Cleanup empties target.
2. Cap quantity at stock. Disable add exactly at the cap, including zero stock.
3. Diagnose the supplied policy.js bug. Add button[data-remove] to each row using decrement from that file. Remove one without going negative. Disable at zero.
4. Refactor quantity behavior into one pure exported change(quantity, delta, stock) in policy.js. Use it for both actions and clamp arbitrary integer deltas to [0, stock]. Preserve decrement for its existing callers.
5. Add a separate summary outside the rows with [data-total] (unit count) and button[data-reset] clearing all rows, disabled at zero total. Keep all controls in sync.

No styles required. Tests use Linkedom and synthetic bubbling clicks. Report after each step via a local run of the checker with the step number as the final argument. No commits.

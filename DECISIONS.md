# Decisions

## Validate derived sources before linking

Check the entire dependency list before attaching the first child. Rolling back a partially attached node would need to distinguish valid sources from the invalid one even during disposal. The extra scan is confined to construction. Initial computation failures still use disposal.

## Reuse identical keyed rows

Keep the two-phase prepare and commit structure in mountList. Snapshot values and compute keys before rendering. Reuse the row record for identical values. For shallow-equal replacements keep the element and scope but record the latest value. Preserve symbol and non-enumerable property comparisons.

Reading the original array again by index risks rendering a different value from the one keyed. A persistent second index would increase retained state. Neither is needed. No public API or migration changes.

## Index edge identity during graph compilation

Keep the ordered edge array for output. Seed a local Set with inherited edge identities and append only unseen triples. JSON encodes endpoint strings and kind without a delimiter convention. A length-prefixed string had a smaller Workspace median in one run but requires maintaining a custom encoding and showed no consistent advantage across sizes. Keep the standard encoding. The index expires after each compile so separate applications can reuse IDs.

## Let HTML identify immediately required route modules

Use esbuild output metadata to emit modulepreload for the active route entry and direct internal static imports. The build already creates page-specific HTML. Keep dynamic imports lazy. Entry-only hints left a second delay. Recursive traversal, runtime prediction and a new public configuration surface have no evidence yet.

## Keep the stock prototypes outside the runtime

The command prototype won on sparse updates against ARC but leaves display consistency to the author. Replay simplifies inspection at a high update cost. Neither handles Workspace concurrency. Preserve the experiment and require stale-response and draft tests before introducing another API.

## Trace identity in browser contexts

Use native randomUUID where available, otherwise format a v4 UUID from getRandomValues. Server trace validation requires UUIDs. A missing convenience method should not prevent UI events from reaching application code.

## Keep the browser specialization experimental

The same row compiled to the same minified bytes as the hand-written control when both used the same constant projection. The isolated benefit came from eliminating binding machinery and unused schema imports. The adapter in a full application still paid for the general runtime and lost per-binding diagnostics. Do not introduce a second renderer API. Require equivalent tracing and dynamic membership before considering automatic specialization.

## Prefer ordering evidence to content equality

A matching cart cannot identify which write produced it. In the experiment a read is held while the head edit awaits its reply. Keep the newest revision, resolve the head once, and reapply the remaining queue. Include retry history and in-flight observations when reducing test schedules. Verify reductions against a small exhaustive reference.

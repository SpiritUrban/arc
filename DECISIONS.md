# Decisions

## Validate derived sources before linking

Check the entire dependency list before attaching the first child. Rolling back a partially attached node would need to distinguish valid sources from the invalid one even during disposal. The extra scan is confined to construction. Initial computation failures still use disposal.

## Reuse identical keyed rows

Keep the two-phase prepare and commit structure in mountList. Snapshot values and compute keys before rendering. Reuse the row record for identical values. For shallow-equal replacements keep the element and scope but record the latest value. Preserve symbol and non-enumerable property comparisons.

Reading the original array again by index risks rendering a different value from the one keyed. A persistent second index would increase retained state. Neither is needed. No public API or migration changes.

## Index edge identity during graph compilation

Keep the ordered edge array for output. Seed a local Set with inherited edge identities and append only unseen triples. JSON encodes endpoint strings and kind without a delimiter convention. A length-prefixed string had a smaller Workspace median in one run but requires maintaining a custom encoding and showed no consistent advantage across sizes. Keep the standard encoding. The index expires after each compile so separate applications can reuse IDs.

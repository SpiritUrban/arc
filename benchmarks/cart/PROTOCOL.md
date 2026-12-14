# Cycle 3 protocol, fixed before implementation

Baseline eb37c4f. Do not edit framework or application files. The existing cart disables edits during a save. Test its live server and UI separately. Add the same optimistic editing extension to an ARC view, a handwritten DOM renderer and a build-generated renderer. Use the actual Workspace operations, authenticated owners and stock. Attribute differences to this slice only.

## Gates

- The cart shows a pending edit immediately. Serialize revision-dependent writes for one owner. Two owners can write concurrently. Roll back only a rejected intent and apply queued edits to the latest confirmed cart. Older reads must never rewind a newer confirmation. Pending state, errors and orders stay partitioned by owner. Checkout atomically affects cart, stock and receipt. Insufficient stock preserves edits. Refresh on invalidation, keep button focus and discard updates after disposal.
- Equal tests before timing. No rollout. Prefer a candidate if it saves at least 20% median mount time and mounted JS heap over the matching ARC extension, stays within 2x manual DOM for both and keeps median optimistic response within 1 ms of manual DOM. Reject a winner that loses correctness or omits build work. Report variability, compilation, payload, mutation counts, allocation proxy and debugging costs.
- Generate shortest failing schedules using an independent oracle. Require no false alarm on the clean fixture and detection of at least two distinct faults. Compare full enumeration with a reduced schedule set. If reduction misses a fault, reject it.
- Blinded repair pilot. Fresh private copies with identical seeded source and black-box grading. Compare ordinary failure, behavioral evidence and evidence plus a compact model. Success requires all checks, fewer attempts or less elapsed time without regressions. One trial per arm cannot establish causality. Preserve failed attempts. Tokens unavailable unless directly metered.

# ARC architecture at 0.15 plus local experiments

Follow an order from [Workspace](examples/workspace/orders/page.tsx) through the [client](examples/workspace/orders/client.ts), [contracts](examples/workspace/orders/contracts.ts) and [server](examples/workspace/orders/server.ts).

| Boundary | Current rationale | Cost to investigate |
| --- | --- | --- |
| Schema and operation definitions | Share input, output and business errors across transports | Repeated validation and browser schema bytes |
| Core compiler and IR v3 | Validate resource scopes and calls before activation. Stand can inspect a plan without opening resources. | Graph construction on repeated mount |
| Resource execution | Start application resources once and schedule request dependencies when ready | Cleanup and cancellation complexity |
| Fullstack client | Explicit query partitions and mutation effects make stale data and ownership inspectable | Many paths for refresh, merge and response propagation |
| Reactive JSX and views | Compile references for inspection and track actual reads for DOM subscriptions | Static and dynamic dependency discovery can diverge |
| Signals and lists | Batch dirty derived nodes. Update subscribed DOM bindings. Retain keyed rows across filters when still present. | Eager invalidation and shallow comparison of fresh records |

The graph describes declared relationships. Runtime traces show which calls actually ran. A page import still executes JavaScript. A keyed row owns a scope, and changing its record can replace its whole subtree. These boundaries matter when reasoning about side effects and local input state.

[Lifecycle and invariants](docs/architecture.md) · [Decisions](DECISIONS.md)

## Alternatives from the stock counter experiment

Start with a user intent, a domain rule and a visible result. A persistent reactive dependency per visible property is one way to connect them. [Two competing implementations](benchmarks/lab/README.md) were run on the same inputs as ARC. A third remains a design hypothesis.

### Direct commands with a sparse write set, prototyped

One delegated event becomes an operation over a sparse map of nonzero quantities. The operation writes the changed row and updates the aggregate by the difference. Reset visits only active rows. There is no browser dependency graph. The concept is small and runtime cost scales with changed rows plus a static DOM and row handles. A maintainer or agent can trace all affected displays in one function. A new display also creates a risk of missing a write. Cheap to implement for local deterministic commands. Concurrent writes and out-of-order server confirmations would need explicit reconciliation. Keep the prototype local until those cases are tested.

### Replayable intent journal, prototyped

The history since reset is authoritative. Replay pure transitions and publish a projection on every action. Debugging has a ready-made reproduction sequence and an agent can edit the reducer separately from markup. Developers must understand replay and avoid repeating side effects. Full replay costs time proportional to history plus projection size and memory proportional to retained history and current rows. Straightforward for short sessions. Long sessions would require checkpoints and idempotency rules. The simple variant was costly for frequent changes.

### Browser forms with server-owned transitions, proposed

Give each legal transition a form action and a URL for the resulting document. The server validates a revision and emits the next HTML representation. The browser owns navigation, focus and submission. No application state replica or framework JS is required for the baseline. Inspect requests and returned documents directly. Agents can work from a form and operation contract with ordinary HTTP tests. This shifts storage, rendering and concurrency costs to the server. It risks slow successive quantity changes, lost drafts and offline failure. Feasible for infrequent approvals. Measure round trips, back navigation and focus before generalizing.

### Current choice

Keep shared domain contracts and execution traces. Treat per-binding graph materialization as a research question. For simple fixed-row controls a local command is sufficient. For Workspace's shared queries and mutation effects, none of the alternatives yet demonstrates the same invalidation, diagnosis and failure recovery with lower total cost.

## Cycle 3 experimental boundary

The [cart experiment](benchmarks/cart/README.md) separates three lifetimes. Product markup, direct field reads, event polarity and immutable quantity bounds can be resolved while building a known row. Owner selection, live resources, pending edits, revision ordering, navigation and cleanup require runtime state. Operation metadata and counterexamples can live outside the browser payload and join execution through trace IDs.

A single row definition runs with ARC projections or symbolic field tokens. In the second case the build emits guarded DOM writes. This works only for a closed grammar and fixed catalog. Keep general reactivity available for arbitrary render functions and dependencies discovered during execution. The production implementation is unchanged.

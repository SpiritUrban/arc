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

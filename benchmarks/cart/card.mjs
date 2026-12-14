import { importApplication } from "../../framework/src/fullstack/reactive-jsx.ts";
export const entry = new URL(
  "../../examples/workspace/app.ts",
  import.meta.url,
);
export async function workspace() {
  const { createApp } = await importApplication(entry);
  const app = createApp();
  await app.compile({ entry });
  return app;
}
export function card(ir) {
  const ids = ["cart.get", "stock.list", "cart.save", "cart.checkout"];
  return {
    operations: ids.map((id) => ({
      id,
      resources: ir.edges
        .filter(
          (e) =>
            e.from === id &&
            e.kind === "DEPENDS_ON" &&
            !e.to.startsWith("contract:"),
        )
        .map((e) => e.to),
      updates: ir.edges
        .filter((e) => e.kind === "UPDATES" && e.from === id + ".submit")
        .map((e) => e.to),
      effects: ir.nodes.find((n) => n.id === id).effects,
    })),
    // Local experimental code is outside the compiled Workspace.
    source: {
      "session.mjs": "owner selection, request scheduling and invalidation",
      "ledger.mjs": "cart confirmation and optimistic projection",
      "catalog.mjs": "shared stock merging",
    },
  };
}

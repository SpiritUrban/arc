import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { internalTransport } from "../../framework/src/fullstack/server.ts";
import { demoUserId } from "../../examples/workspace/users/contracts.ts";
import { workspace, card } from "./card.mjs";

export async function host() {
  const app = await workspace();
  await app.start();
  const transport = internalTransport(app);
  const owners = [demoUserId];
  const model = card(app.graph());
  const log = [];
  async function rpc(operation, owner, input) {
    const id = randomUUID();
    const response = await transport(
      new Request("http://localhost/_arc/call/" + operation, {
        method: "POST",
        body: JSON.stringify(input),
        headers: {
          "content-type": "application/json",
          "x-arc-trace-id": id,
          authorization: "Bearer " + owners[owner],
        },
      }),
    );
    const result = await response.json();
    const trace = app.traces.find((t) => t.id === id);
    assert.equal(trace?.operation, operation);
    const declaration = model.operations.find((op) => op.id === operation);
    if (declaration) {
      const spans = trace.spans.map((s) => s.node);
      assert.ok(spans.some((node) => node.startsWith("orders.repository.")));
      log.push({
        id,
        operation,
        owner,
        revision: input.revision,
        spans,
        resources: declaration.resources,
        invalidates: declaration.updates,
        outcome: result.ok ? "ok" : result.error,
      });
    }
    return result;
  }
  const second = await rpc("users.create", 0, {
    name: "Second Owner",
    email: "second@example.com",
  });
  assert.ok(second.ok);
  owners.push(second.value.id);
  return { app, owners, log, rpc, close: () => app.close() };
}

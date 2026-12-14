import assert from "node:assert/strict";
import { host } from "./host.mjs";

// Validate a counterexample generated against the small oracle against real
// Workspace calls and correlate each response with the server trace.
export async function replayWorkspace(session, witness) {
  const server = await host();
  try {
    let hold = false,
      release,
      blocked,
      reading,
      view;
    const delivery = [];
    const model = session(
      async (op, owner, input) => {
        const delay = hold && op === "cart.get";
        if (delay) hold = false;
        const response = await server.rpc(op, owner, input);
        assert.ok(response.ok);
        if (delay) {
          await new Promise((resolve) => {
            release = resolve;
            blocked();
          });
          delivery.push("release:" + op);
        } else delivery.push(op);
        return response.value;
      },
      (v) => (view = v),
      100,
    );
    await model.select(0);
    for (const event of witness.path) {
      switch (event) {
        case "read": {
          hold = true;
          const waiting = new Promise((resolve) => (blocked = resolve));
          reading = model.refresh();
          await waiting;
          break;
        }
        case "save":
          await model.change("paper", 1);
          break;
        case "deliver":
          release();
          await reading;
          break;
        default:
          throw Error("Unsupported witness event " + event);
      }
    }
    model.dispose();
    return {
      path: witness.path,
      expected: witness.expected,
      actual: view.total,
      delivery,
      server: server.log,
    };
  } finally {
    await server.close();
  }
}

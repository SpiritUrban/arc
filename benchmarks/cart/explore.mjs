// Each symbol is a deterministic server/UI event. The oracle tracks units,
// not the client's line objects or its merge and rollback implementation.
export function schedules(depth = 5, reduced = false) {
  const queue = [
    { path: [], selected: 0, server: [0, 0], held: null, failures: [0, 0] },
  ];
  const seen = new Set();
  const cases = [];
  for (const node of queue) {
    const { path, selected, server, held } = node;
    if (path.length >= depth) continue;
    const actions = [
      "switch",
      "save",
      "reject",
      ...(held ? ["deliver"] : ["read"]),
    ];
    for (const event of actions) {
      const next = {
        ...node,
        path: [...path, event],
        server: [...server],
        failures: [...node.failures],
      };
      if (event === "reject")
        next.failures[selected] = Math.min(2, next.failures[selected] + 1);
      if (event === "save") next.failures[selected] = 0;
      if (event === "switch") next.selected = 1 - selected;
      if (event === "save") next.server[selected]++;
      if (event === "read")
        next.held = { owner: selected, units: server[selected] };
      if (event === "deliver") next.held = null;
      cases.push(next);
      const key = JSON.stringify([
        next.selected,
        next.server,
        next.held,
        reduced === "failures" ? next.failures : null,
      ]);
      if (!reduced || !seen.has(key)) queue.push(next);
      seen.add(key);
    }
  }
  return cases;
}

export async function replay(session, path) {
  const server = [0, 0],
    calls = [];
  let selected = 0,
    hold = false,
    pending,
    reject = false,
    view;
  const snapshot = (owner) => ({
    revision: server[owner],
    lines: server[owner] ? [{ sku: "paper", quantity: server[owner] }] : [],
  });
  const model = session(
    async (operation, owner, input) => {
      const span = { operation, owner, input };
      calls.push(span);
      if (operation === "stock.list")
        return [{ sku: "paper", product: "Paper", available: 12, revision: 1 }];
      if (operation === "cart.save") {
        if (reject) {
          span.error = "OFFLINE";
          throw Error(span.error);
        }
        if (input.revision !== server[owner]) throw Error("CART_CHANGED");
        server[owner]++;
      }
      const value = snapshot(owner);
      span.revision = value.revision;
      if (hold && operation === "cart.get") {
        hold = false;
        await new Promise((resolve) => (pending = resolve));
        span.deliveredAfter = calls.length;
      }
      return value;
    },
    (next) => (view = next),
    100,
  );
  await model.select(0);
  let read;
  for (const event of path) {
    if (event === "read") {
      hold = true;
      read = model.refresh();
    }
    if (event === "deliver") {
      pending();
      await read;
    }
    if (event === "switch") {
      selected = 1 - selected;
      await model.select(selected);
    }
    if (event === "save" || event === "reject") {
      reject = event === "reject";
      await model.change("paper", 1);
      reject = false;
    }
  }
  model.dispose();
  return { actual: view.total, calls };
}

export async function verify(session, cases) {
  for (const { path, server, selected } of cases) {
    const { actual, calls } = await replay(session, path);
    if (actual !== server[selected])
      return { path, selected, expected: server[selected], actual, calls };
  }
  return null;
}

// Orthogonal overlap model. One delayed first result, a second intent and
// optional read-back. The server can commit before the client gets the answer.
export async function overlap(session) {
  for (const reject of [false, true])
    for (const read of [false, true]) {
      let units = 0,
        finish,
        view,
        first = true;
      const snapshot = () => ({
        revision: units,
        lines: units ? [{ sku: "paper", quantity: units }] : [],
      });
      const model = session(
        async (operation) => {
          if (operation === "stock.list")
            return [
              { sku: "paper", product: "Paper", available: 12, revision: 1 },
            ];
          if (operation === "cart.get") return snapshot();
          if (first) {
            first = false;
            if (!reject) units++;
            await new Promise((resolve) => (finish = resolve));
            if (reject) throw Error("OFFLINE");
          } else units++;
          return snapshot();
        },
        (value) => (view = value),
        100,
      );
      await model.select(0);
      const task = model.change("paper", 1);
      await model.change("paper", 1);
      const path = ["start", "queue"];
      if (read) {
        await model.refresh();
        path.push("readBack");
      }
      if (view.total !== 2) return { path, expected: 2, actual: view.total };
      finish();
      await task;
      model.dispose();
      path.push(reject ? "reject" : "ack");
      const expected = reject ? 1 : 2;
      if (view.total !== expected)
        return { path, expected, actual: view.total };
    }
  return null;
}

// A refresh during a pending write can also contain a later external edit.
// Always suppressing refreshes is not a valid repair.
export async function concurrentRefresh(session) {
  let finish,
    view,
    revision = 0;
  const value = (revision) => ({
    revision,
    lines: revision ? [{ sku: "paper", quantity: revision }] : [],
  });
  const model = session(
    async (operation) => {
      if (operation === "stock.list")
        return [{ sku: "paper", product: "Paper", available: 12, revision: 1 }];
      if (operation === "cart.get") return value(revision);
      await new Promise((resolve) => (finish = resolve));
      return value(1);
    },
    (data) => (view = data),
    100,
  );
  await model.select(0);
  const task = model.change("paper", 1);
  revision = 2;
  await model.refresh();
  finish();
  await task;
  model.dispose();
  if (view.total !== 2)
    return {
      path: ["save", "external", "readBack", "ack"],
      expected: 2,
      actual: view.total,
    };
  return null;
}

// Held-out check. Revision two contains our first edit plus an unrelated SKU.
// No delivery order may make a single paper appear twice.
export async function interveningItem(session) {
  let finish,
    view,
    readBack = false;
  const first = { revision: 1, lines: [{ sku: "paper", quantity: 1 }] };
  const model = session(
    async (operation) => {
      if (operation === "stock.list")
        return ["paper", "notebook"].map((sku) => ({
          sku,
          product: sku,
          revision: 1,
          available: 8,
        }));
      if (operation === "cart.get")
        return readBack
          ? {
              revision: 2,
              lines: [...first.lines, { sku: "notebook", quantity: 1 }],
            }
          : { revision: 0, lines: [] };
      await new Promise((resolve) => (finish = resolve));
      return first;
    },
    (state) => (view = state),
    100,
  );
  await model.select(0);
  const task = model.change("paper", 1);
  readBack = true;
  await model.refresh();
  const during = view.rows[0].quantity;
  finish();
  await task;
  model.dispose();
  if (during !== 1 || view.total !== 2)
    return {
      path: ["start", "otherSku", "readBack", "ack"],
      paper: during,
      final: view.total,
    };
  return null;
}

import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { jsx } from "../framework/src/web/jsx-runtime.ts";
import { each, flush, mount, state, view } from "../framework/src/web/index.ts";

type Item = { id: number; name: string };
type Target = ReturnType<typeof parseHTML>["document"]["body"];
function arc(target: Target, initial: Item[]) {
  const users = state({ id: "users", initial });
  const page = view({
    id: "directory",
    template: () =>
      jsx("ul", {
        children: each(users, (user) => jsx("li", { children: user.name })),
      }),
  });
  const instance = mount(page, target as unknown as Element);
  return {
    update(items: Item[]) {
      users.set(items);
      flush();
    },
    dispose() {
      instance.unmount();
      users.dispose();
    },
  };
}

// Specialized to unique numeric IDs and one visible string.
function vanilla(target: Target, initial: Item[]) {
  const document = target.ownerDocument;
  const list = document.createElement("ul");
  target.append(list);
  let rows = new Map<number, { name: string; node: Target }>();
  function update(items: Item[]) {
    const next = new Map<number, { name: string; node: Target }>();
    for (const { id, name } of items) {
      let row = rows.get(id);
      if (row?.name !== name) {
        const node = document.createElement("li");
        node.textContent = name;
        row = { name, node };
      }
      next.set(id, row);
    }
    for (const [id, row] of rows) if (next.get(id) !== row) row.node.remove();
    let before: Target | null = null;
    for (let i = items.length - 1; i >= 0; i--) {
      const { node } = next.get(items[i].id)!;
      if (node.parentNode !== list || node.nextSibling !== before)
        list.insertBefore(node, before);
      before = node;
    }
    rows = next;
  }
  update(initial);
  return {
    update,
    dispose() {
      list.remove();
    },
  };
}

const users = Array.from({ length: 1000 }, (_, id) => ({
  id,
  name: "User " + id,
}));
const edited = users.with(500, { id: 500, name: "Changed" });
const scenarios = {
  stable: [users.slice(), users],
  edit: [edited, users],
  fresh: [users.map((user) => ({ ...user })), users],
  filter: [users.slice(0, 990), users],
};
function median(values: number[]) {
  return +values
    .sort((a, b) => a - b)
    [Math.floor(values.length / 2)].toFixed(3);
}
for (const create of [vanilla, arc]) {
  const times = new Map<string, number[]>();
  for (let run = -3; run < 11; run++) {
    const { document } = parseHTML("<html><body></body></html>");
    const target = document.body;
    function measure(name: string, fn: () => void, count = 1) {
      const start = performance.now();
      fn();
      const ms = (performance.now() - start) / count;
      if (!times.has(name)) times.set(name, []);
      if (run >= 0) times.get(name)!.push(ms);
    }
    let app!: ReturnType<typeof arc>;
    measure("mount", () => {
      app = create(target, users);
    });
    const first = target.querySelector("li");
    for (const [name, [next, original]] of Object.entries(scenarios)) {
      for (const items of [next, original]) {
        app.update(items);
        assert.equal(target.querySelector("li"), first);
        assert.deepEqual(
          Array.from(target.querySelectorAll("li"), (li) => li.textContent),
          items.map((i) => i.name),
        );
      }
      measure(
        name,
        () => {
          for (let i = 0; i < 20; i++) {
            app.update(next);
            app.update(original);
          }
        },
        40,
      );
    }
    app.dispose();
    assert.equal(target.childNodes.length, 0);
    await Promise.resolve();
  }
  console.log(
    create.name,
    "median ms",
    Object.fromEntries([...times].map(([k, v]) => [k, median(v)])),
  );
}

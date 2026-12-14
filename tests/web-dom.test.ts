import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { jsx, reactiveEvent } from "@arc/framework/web/jsx-runtime";
import { compileArchitecture } from "@arc/framework/core";
import type { BrowserEvent } from "../framework/src/neutral/protocol.ts";
import {
  state,
  signal,
  action,
  binding,
  each,
  project,
  render,
  startWeb,
  view,
  mount,
  tick,
  webResource,
} from "../framework/src/web/index.ts";

test("JSX references add resource dependencies without running the expression", async () => {
  const { document } = parseHTML('<div id="app"></div>');
  const target = document.querySelector("#app")!;
  let loads = 0;
  let reads = 0;
  const resource = webResource({
    id: "inferred-resource",
    callable: true,
    async load() {
      loads++;
      return "ready";
    },
  });
  const page = view({
    id: "inferred-page",
    template: () => jsx("p", {
      children: render(() => {
        reads++;
        return resource().data ?? "loading";
      }, () => [resource]),
    }),
  });
  const graph = compileArchitecture([page]);
  assert.ok(graph.edges.some((edge) =>
    edge.from === resource.id && edge.to.endsWith(".render") && edge.kind === "BINDS",
  ));
  assert.equal(reads, 0);
  assert.equal(loads, 0);
  const app = startWeb(page, target);
  assert.equal(loads, 1);
  await tick();
  assert.equal(target.textContent, "ready");
  app.dispose();
});

test("a resource refresh handler registers its resource and continues the browser trace", async () => {
  const { document, window } = parseHTML('<div id="app"></div>');
  const target = document.querySelector("#app")!;
  const events: BrowserEvent[] = [];
  const reads: string[] = [];
  const resource = webResource({
    id: "retry.resource",
    async load(_input, { trace }) {
      reads.push(trace.traceId);
      return "ready";
    },
  });
  const page = view({
    id: "retry.page",
    template: () => jsx("button", { onClick: resource.refresh, children: "Retry" }),
  });
  assert.ok(compileArchitecture([page]).edges.some(({ from, to, kind }) =>
    from.endsWith(".on:click") && to === resource.id && kind === "TRIGGERS",
  ));
  const wrapped = view({
    id: "retry.wrapped",
    template: () => jsx("button", {
      onClick: reactiveEvent(() => resource.refresh(), () => resource),
    }),
  });
  assert.ok(compileArchitecture([wrapped]).edges.some(({ from, to, kind }) =>
    from.endsWith(".on:click") && to === resource.id && kind === "TRIGGERS",
  ));
  const deferred = view({
    id: "retry.deferred",
    template: () => jsx("div", {
      children: render(() => jsx("button", { onClick: resource.refresh }), () => [resource.refresh]),
    }),
  });
  assert.ok(compileArchitecture([deferred]).edges.some(({ from, to, kind }) =>
    from.endsWith(".render") && to === resource.id && kind === "DEPENDS_ON",
  ));
  const app = startWeb(page, target, { telemetry: { emit: (event) => events.push(event) } });
  try {
    await tick();
    assert.equal(reads.length, 1);
    const beforeClick = events.length;
    target.querySelector("button")!.dispatchEvent(new window.Event("click"));
    await tick();
    const click = events.slice(beforeClick).find(({ type }) => type === "binding.event");
    const refresh = events.slice(beforeClick).find(({ type }) => type === "resource.started");
    assert.ok(click?.traceId);
    assert.equal(refresh?.traceId, click.traceId);
    assert.deepEqual(reads.slice(1), [click.traceId]);
  } finally {
    app.dispose();
  }
});

test("view-local state and derived values have stable IDs and independent mounts", async () => {
  const { document, window } = parseHTML('<div id="app"></div>');
  const target = document.querySelector("#app")!;
  const page = view({
    id: "search-page",
    state: () => ({ search: "" }),
    template({ search }, { derive }) {
      const result = derive(search, (value) => value.toUpperCase());
      return jsx("section", {
        children: [
          jsx("input", { "bind:value": search }),
          jsx("output", { children: result }),
        ],
      });
    },
  });
  const graph = compileArchitecture([page]);
  assert.ok(graph.edges.some((edge) =>
    edge.kind === "BINDS" && edge.from === "search-page.state.search",
  ));
  assert.ok(graph.edges.some((edge) =>
    edge.kind === "BINDS" && edge.from === "search-page.derived.0",
  ));

  const first = mount(page, target);
  const second = mount(page, target);
  const [firstInput, secondInput] = target.querySelectorAll("input");
  firstInput.value = "first";
  firstInput.dispatchEvent(new window.Event("input"));
  await tick();
  assert.deepEqual(
    Array.from(target.querySelectorAll("output"), (node) => node.textContent),
    ["FIRST", ""],
  );
  first.unmount();
  secondInput.value = "second";
  secondInput.dispatchEvent(new window.Event("input"));
  await tick();
  const third = mount(page, target);
  assert.deepEqual(
    Array.from(target.querySelectorAll("output"), (node) => node.textContent),
    ["SECOND", ""],
  );
  second.unmount();
  third.unmount();
});

test("JSX composition registers, mounts and disposes nested views", async () => {
  const { document } = parseHTML('<div id="app"></div>');
  const target = document.querySelector("#app")!;
  const message = state({ id: "nested.message", initial: "hello" });
  const child = view({
    id: "nested.child",
    template: () => jsx("p", { children: message }),
  });
  const root = view({
    id: "nested.root",
    template: () => jsx("main", { children: child }),
  });

  const graph = compileArchitecture([root]);
  assert.ok(graph.edges.some(({ from, to }) =>
    [from, to].includes(root.id) && [from, to].includes(child.id),
  ));
  const app = startWeb(root, target);
  assert.equal(target.querySelector("main > p")?.textContent, "hello");
  message.set("updated");
  await tick();
  assert.equal(target.textContent, "updated");
  app.dispose();
  assert.equal(target.childNodes.length, 0);
  assert.equal(message._listeners.size, 0);
});

test("render tracks only the active JSX branch and unsubscribes on unmount", async () => {
  const { document } = parseHTML('<div id="app"></div>');
  const target = document.querySelector("#app")!;
  const show = state({ id: "show", initial: false });
  const count = state({ id: "count", initial: 1 });
  const page = view({
    id: "conditional",
    needs: count,
    template: () => jsx("div", {
      children: ["before", render.when(show,
        () => [jsx("strong", { children: count.get() }), "!"],
        "hidden",
      ), render.when(() => show() && count() > 1, "more"), "after"],
    }),
  });
  assert.ok(compileArchitecture([page]).edges.some((edge) =>
    edge.from === show.id && edge.to.endsWith(".render") && edge.kind === "BINDS",
  ));
  const mounted = mount(page, target);
  assert.equal(target.textContent, "beforehiddenafter");
  assert.equal(count._listeners.size, 0);
  show.set(true);
  await tick();
  assert.equal(target.textContent, "before1!after");
  count.set(2);
  await tick();
  assert.equal(target.textContent, "before2!moreafter");
  show.set(false);
  await tick();
  assert.equal(target.textContent, "beforehiddenafter");
  assert.equal(count._listeners.size, 0);
  mounted.unmount();
  assert.equal(show._listeners.size, 0);
});

test("render.present shows a fallback only for null or undefined", async () => {
  const { document } = parseHTML('<div id="app"></div>');
  const target = document.querySelector("#app")!;
  const value = state<number | null | undefined>({ id: "present.value", initial: undefined });
  const page = view({
    id: "present",
    template: () => jsx("div", {
      children: [
        render.present(value, (number) => number.toFixed(), "empty"),
        render.present(value, jsx("strong", { children: " present" })),
      ],
    }),
  });
  const mounted = mount(page, target);
  try {
    assert.equal(target.textContent, "empty");
    value.set(0);
    await tick();
    assert.equal(target.textContent, "0 present");
    value.set(null);
    await tick();
    assert.equal(target.textContent, "empty");
  } finally {
    mounted.unmount();
    value.dispose();
  }
});

test("render cleans up onClick and traces writes to callable state", async () => {
  const { document, window } = parseHTML('<div id="app"></div>');
  const target = document.querySelector("#app")!;
  const row = signal({ id: "row", initial: "first" });
  const selected = signal({ id: "selected-row", initial: "" });
  const page = view({
    id: "row-events",
    template: () => jsx("div", {
      children: render(() => {
        const id = row();
        return jsx("button", { children: id, onClick: selected.setTo(id) });
      }),
    }),
  });
  const mounted = mount(page, target);
  const first = target.querySelector("button")!;
  assert.equal(selected(), "");
  row.set("second");
  await tick();
  first.dispatchEvent(new window.Event("click"));
  assert.equal(selected.get(), "");
  const second = target.querySelector("button")!;
  second.dispatchEvent(new window.Event("click"));
  assert.equal(selected(), "second");
  assert.ok(selected._trace?.traceId);
  mounted.unmount();
  selected.set("");
  second.dispatchEvent(new window.Event("click"));
  assert.equal(selected.get(), "");
});
test("bound forms share a document reset listener and release it after the last unmount", async (t) => {
  const { document, window } = parseHTML('<div id="app"></div>');
  const root = document.querySelector("#app")!;
  const add = t.mock.method(document, "addEventListener");
  const remove = t.mock.method(document, "removeEventListener");
  const first = state({ id: "first.reset", initial: "first" });
  const second = state({ id: "second.reset", initial: "second" });
  const mountForm = (value: typeof first) => mount(view({
    id: `${value.id}.form`,
    template: () => jsx("form", { children: jsx("input", { "bind:value": value }) }),
  }), root);
  const firstMount = mountForm(first);
  const secondMount = mountForm(second);
  const [firstForm, secondForm] = root.querySelectorAll("form");
  for (const form of [firstForm, secondForm]) {
    // LinkeDOM does not expose the form owner of the input.
    Object.defineProperty(form.querySelector("input")!, "form", { value: form });
  }
  const reset = (form: Element) => form.dispatchEvent(new window.Event("reset", { bubbles: true }));
  try {
    assert.equal(add.mock.calls.filter(({ arguments: args }) => args[0] === "reset").length, 1);
    first.set("edited first");
    second.set("edited second");
    reset(firstForm);
    await tick();
    assert.equal(first(), "first");
    assert.equal(second(), "edited second");
    firstMount.unmount();
    assert.equal(remove.mock.calls.filter(({ arguments: args }) => args[0] === "reset").length, 0);
    reset(secondForm);
    secondMount.unmount();
    await tick();
    assert.equal(second(), "edited second");
    assert.equal(remove.mock.calls.filter(({ arguments: args }) => args[0] === "reset").length, 1);
  } finally {
    firstMount.unmount();
    secondMount.unmount();
    first.dispose();
    second.dispose();
  }
});

test("view setup once, fine-grained bindings and listener/subscription cleanup", async () => {
  const { document } = parseHTML('<div id="app"></div>');
  const count = state({ id: "count", initial: 0 }),
    other = state({ id: "other", initial: 0 });
  let setups = 0,
    updated = 0;
  const label = binding({ id: "label", type: "text", sources: [count] });
  const event = binding({
    id: "click",
    type: "event",
    sources: [],
    handler: () => count.update((v) => v + 1),
  });
  const hidden = binding({
    id: "hidden",
    type: "visible",
    sources: [count],
    format: (v) => v > 0,
  });
  const title = binding({
    id: "title",
    type: "attribute",
    name: "title",
    sources: [other],
  });
  const page = view({
    id: "page",
    bindings: [label, event, hidden, title],
    setup({ document, bind }) {
      setups++;
      const button = document.createElement("button");
      bind(label, button);
      bind(event, button);
      bind(hidden, button);
      bind(title, button);
      return button;
    },
  });
  const mounted = mount(
    page,
    document.querySelector("#app")! as unknown as Element,
    {
      telemetry: {
        emit(e) {
          if (e.type === "binding.updated") updated++;
        },
      },
    },
  );
  const button = document.querySelector("button")!;
  button.dispatchEvent(new document.defaultView!.Event("click"));
  await tick();
  assert.equal(button.textContent, "1");
  assert.equal(setups, 1);
  assert.equal(updated, 5);
  mounted.unmount();
  assert.equal(count._listeners.size, 0);
  button.dispatchEvent(new document.defaultView!.Event("click"));
  assert.equal(count.get(), 1);
  assert.equal(document.querySelector("button"), null);
  count.dispose();
  other.dispose();
});

test("TSX changes the bound list region without rerunning the template", async () => {
  const { document } = parseHTML('<div id="app"></div>');
  const items = state({ id: "items", initial: ["<first>"] });
  const rows = binding({
    id: "rows",
    type: "children",
    sources: [items],
    format: (labels: string[]) =>
      labels.map((label) => jsx("li", {
        children: [label, jsx("input", { value: label, "bind:value": undefined })],
      })),
  });
  let renders = 0;
  const page = view({
    id: "list.page",
    bindings: [rows],
    template() {
      renders++;
      return jsx("main", {
        children: jsx("ul", { bind: rows }),
      });
    },
  });
  const target = document.querySelector("#app")!;
  const instance = mount(page, target as unknown as Element);
  const list = target.querySelector("ul")!;
  assert.equal(list.querySelector("li")!.textContent, "<first>");
  assert.equal(list.querySelector("input")!.value, "<first>");
  assert.equal(list.querySelector("input")!.hasAttribute("bind:value"), false);
  assert.equal(list.querySelector("first"), null);
  items.set(["second", "third"]);
  await tick();
  assert.equal(target.querySelector("ul"), list);
  assert.deepEqual(
    Array.from(list.querySelectorAll("li"), (row) => row.textContent),
    ["second", "third"],
  );
  assert.deepEqual(Array.from(list.querySelectorAll("input"), (input) => input.value), ["second", "third"]);
  assert.equal(renders, 1);
  instance.unmount();
  assert.equal(items._listeners.size, 0);
  assert.equal(target.firstChild, null);
  items.dispose();
});

test("reactive TSX text updates in place and releases subscriptions on unmount", async () => {
  const { document } = parseHTML('<div id="app"></div>');
  const count = state({ id: "text.count", initial: 0 });
  const page = view({
    id: "text.page",
    template: () => jsx("p", {
      children: ["Кількість: ", count, jsx("strong", { children: project(count, (n) => n * 2) })],
    }),
  });
  const target = document.querySelector("#app")!;
  const instance = mount(page, target as unknown as Element);
  const paragraph = target.querySelector("p")!;
  const label = paragraph.firstChild;
  const value = label!.nextSibling;
  const strong = paragraph.querySelector("strong")!;
  const doubled = strong.firstChild;
  assert.equal(paragraph.textContent, "Кількість: 00");
  assert.equal(value?.nodeType, 3);
  assert.equal(doubled?.nodeType, 3);
  count.set(3);
  await tick();
  assert.equal(paragraph.textContent, "Кількість: 36");
  assert.equal(paragraph.firstChild, label);
  assert.equal(label!.nextSibling, value);
  assert.equal(strong.firstChild, doubled);
  instance.unmount();
  assert.equal(count._listeners.size, 0);
  count.dispose();
});

test("keyed JSX lists retain unchanged rows across additions, edits and reordering", async () => {
  if (false) {
    // @ts-expect-error Rows without an ID require an explicit key.
    each(() => [{ label: "First" }], { render: (item) => jsx("li", { children: item.label }) });
    // @ts-expect-error A bare renderer also requires rows with an ID.
    each(() => [{ label: "First" }], () => jsx("li", {}));
  }
  const { document } = parseHTML('<div id="app"></div>');
  const items = state({
    id: "list.items",
    initial: [{ id: 1, label: "First" }, { id: 2, label: "Second" }],
  });
  const page = view({
    id: "keyed.page",
    template: () => jsx("ul", {
      children: each(items, {
        empty: jsx("li", { children: "Empty" }),
        render: (item) => jsx("li", {
          children: [item.label, jsx("input", { value: item.label })],
        }),
      }),
    }),
  });
  const { edges } = compileArchitecture([page]);
  assert.ok(edges.some((edge) =>
    edge.from === items.id && edge.kind === "BINDS" && edge.to.endsWith(".each"),
  ));
  const target = document.querySelector("#app")!;
  const mounted = mount(page, target as unknown as Element);
  const [first, second] = target.querySelectorAll("li");
  first.querySelector("input")!.value = "Local edit";

  items.set([{ id: 1, label: "First" }, { id: 3, label: "Third" }, { id: 2, label: "Second" }]);
  await tick();
  assert.deepEqual(Array.from(target.querySelectorAll("li"), (row) => row.textContent), ["First", "Third", "Second"]);
  assert.equal(target.querySelectorAll("li")[0], first);
  assert.equal(target.querySelectorAll("li")[2], second);
  assert.equal(first.querySelector("input")!.value, "Local edit");

  items.set([{ id: 2, label: "Second" }, { id: 1, label: "Changed" }]);
  await tick();
  const rows = target.querySelectorAll("li");
  assert.deepEqual(Array.from(rows, (row) => row.textContent), ["Second", "Changed"]);
  assert.equal(rows[0], second);
  assert.notEqual(rows[1], first);
  items.set([]);
  await tick();
  assert.equal(target.textContent, "Empty");
  mounted.unmount();
  assert.equal(items._listeners.size, 0);
  items.dispose();
});

test("TSX directives declare graph nodes before mount and preserve form behavior", async () => {
  const field = state({ id: "form.field", initial: "before" });
  let complete!: () => void;
  let submissions = 0;
  const save = action({
    id: "form.save",
    needs: { field },
    async run() {
      submissions++;
      await new Promise<void>((resolve) => {
        complete = resolve;
      });
    },
  });
  const page = view({
    id: "form.page",
    template: () =>
      jsx("form", {
        "on:submit": save,
        children: [
          jsx("input", { "bind:value": field }),
          jsx("input", { id: "unbound", value: "initial", "bind:value": undefined }),
          jsx("p", { "bind:text": field }),
          jsx("button", { "bind:disabled": save.running }),
          jsx("button", { id: "auto-submit" }),
          jsx("button", { id: "locked-submit", type: "submit", disabled: true }),
          jsx("button", { id: "regular-button", type: "button" }),
        ],
      }),
  });
  const graph = compileArchitecture([page]);
  assert.equal(graph.nodes.filter((node) => node.kind === "binding").length, 6);
  assert.ok(graph.edges.some((edge) =>
    edge.kind === "BINDS" && edge.from === save.running.id && edge.to.endsWith(".aria-busy"),
  ));
  assert.ok(
    graph.edges.some((edge) => edge.kind === "TRIGGERS" && edge.to === save.id),
  );
  assert.equal(
    graph.edges.filter((edge) => edge.kind === "BINDS" && edge.from === field.id)
      .length,
    3,
  );

  const { document, window } = parseHTML('<div id="app"></div>');
  const target = document.querySelector("#app")!;
  const instance = mount(page, target as unknown as Element);
  const input = target.querySelector("input")!;
  const form = target.querySelector("form")!;
  assert.equal(form.getAttribute("aria-busy"), "false");
  assert.equal(input.value, "before");
  input.value = "after";
  input.dispatchEvent(new window.Event("input"));
  await tick();
  assert.equal(field.get(), "after");
  assert.equal(target.querySelector("p")!.textContent, "after");
  const unbound = target.querySelector<HTMLInputElement>("#unbound")!;
  assert.equal(unbound.value, "initial");
  assert.equal(unbound.hasAttribute("bind:value"), false);
  unbound.value = "local edit";
  unbound.dispatchEvent(new window.Event("input"));
  assert.equal(field.get(), "after");

  const submit = () =>
    form.dispatchEvent(new window.Event("submit", { cancelable: true }));
  const auto = target.querySelector<HTMLButtonElement>("#auto-submit")!;
  const locked = target.querySelector<HTMLButtonElement>("#locked-submit")!;
  const regular = target.querySelector<HTMLButtonElement>("#regular-button")!;
  assert.equal(submit(), false);
  assert.equal(auto.disabled, true);
  assert.equal(submit(), false);
  await tick();
  assert.equal(submissions, 1);
  assert.equal(form.getAttribute("aria-busy"), "true");
  assert.equal(target.querySelector("button")!.disabled, true);
  complete();
  await new Promise<void>((resolve) => setImmediate(resolve));
  await tick();
  assert.equal(target.querySelector("button")!.disabled, false);
  assert.equal(auto.disabled, false);
  assert.equal(form.getAttribute("aria-busy"), "false");
  assert.equal(locked.disabled, true);
  assert.equal(regular.disabled, false);
  instance.unmount();
  assert.equal(field._listeners.size, 0);
  assert.equal(submit(), true);
  save.dispose();
  field.dispose();
});

test("each uses one snapshot for keys and rendered values across updates", async () => {
  const { document } = parseHTML('<div id="app"></div>');
  let reads = 0;
  const items = state({
    id: "snapshot.items",
    initial: [{ id: 1, name: "Alice" }],
  });
  const page = view({
    id: "snapshot.page",
    template: () => jsx("ul", {
      children: each(items, (item) => jsx("li", { children: item.name })),
    }),
  });
  const target = document.querySelector("#app")!;
  const instance = mount(page, target as unknown as Element);
  const first = target.querySelector("li");
  const itemsInitial = items()[0];
  const next = items().slice();
  Object.defineProperty(next, 0, {
    get() {
      reads++;
      return itemsInitial;
    },
  });
  items.set(next);
  await tick();
  assert.equal(reads, 1);
  assert.equal(target.querySelector("li"), first);
  instance.unmount();
  items.dispose();
});

test("clicks still run with trace IDs when randomUUID is unavailable", (t) => {
  const { document } = parseHTML('<div id="app"></div>');
  const target = document.querySelector("#app")!;
  const events: BrowserEvent[] = [];
  let clicks = 0;
  const page = view({
    id: "trace.click",
    template: () => jsx("button", { onClick: () => { clicks++; } }),
  });
  const instance = mount(page, target as unknown as Element, {
    telemetry: { emit: event => events.push(event) },
  });
  t.after(() => instance.unmount());
  const crypto = globalThis.crypto;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto")!;
  t.after(() => Object.defineProperty(globalThis, "crypto", descriptor));
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: { getRandomValues: crypto.getRandomValues.bind(crypto) },
  });
  target.querySelector("button")!.click();
  target.querySelector("button")!.click();
  assert.equal(clicks, 2);
  const ids = events.filter(e => e.type === "binding.event").map(e => e.traceId);
  assert.equal(new Set(ids).size, 2);
  for (const id of ids)
    assert.match(id!, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

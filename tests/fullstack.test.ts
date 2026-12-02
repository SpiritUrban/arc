import { test } from "node:test";
import assert from "node:assert/strict";
import {
  application,
  compileArchitecture,
  operation,
  resource,
  s,
  ok,
} from "../framework/src/index.ts";
import { internalTransport } from "../framework/src/fullstack/server.ts";
import {
  entityUpdates,
  mutation,
  query,
  remoteClient,
  remoteCall,
  remoteApi,
  setFrom,
  telemetryTransport,
  type RemoteQuery,
} from "../framework/src/fullstack/client.ts";
import { operationContract, type Infer } from "../framework/src/core-entry.ts";
import { jsx, reactiveEvent } from "../framework/src/web/jsx-runtime.ts";
import { state, tick } from "../framework/src/web/reactive.ts";
import { pageView, view } from "../framework/src/web/view.ts";

test("remote clients share static headers and transport between queries and mutations", async () => {
  const input = s.object({});
  const read = operationContract({ id: "client.read", input, output: s.string() });
  const write = operationContract({ id: "client.write", input, output: s.string() });
  for (const headers of [undefined, { "x-api-version": "2" }]) {
    const requests: unknown[] = [];
    const client = remoteApi({
      baseUrl: "https://example.test",
      headers,
      fetch: async (url, init) => {
        const sent = new Headers(init?.headers);
        requests.push([String(url), sent.get("x-api-version"), sent.get("content-type")]);
        return Response.json({ ok: true, value: "Ready" });
      },
    });
    const data = client.query(read, { cache: true });
    const save = client.mutation(write);
    try {
      await data.refresh();
      assert.equal(data.data(), "Ready");
      assert.equal((await save.run({})).ok, true);
      assert.deepEqual(requests, ["client.read", "client.write"].map((id) => [
        `https://example.test/_arc/call/${id}`, headers?.["x-api-version"] ?? null, "application/json",
      ]));
    } finally {
      data.dispose();
      save.dispose();
    }
  }
});

test("remote clients use Bearer tokens on queries and mutations", async () => {
  const read = operationContract({ id: "bearer.read", input: s.object({}), output: s.string() });
  const write = operationContract({ id: "bearer.write", input: s.object({}), output: s.string() });
  const token = state({ id: "bearer.token", initial: "first" });
  const requests: (string | null)[] = [];
  const send: typeof fetch = async (_url, init) => {
    requests.push(new Headers(init?.headers).get("authorization"));
    return Response.json({ ok: true, value: "Ready" });
  };
  const client = remoteApi({
    bearer: token,
    key: (value) => value.toLowerCase(),
    fetch: send,
  });
  const explicitSource = remoteApi({ from: token, bearer: true, fetch: send }).query(read);
  const projectedData = remoteApi({
    from: token,
    bearer: (value) => value.toUpperCase(),
    fetch: send,
  }).query(read);
  if (false) {
    // @ts-expect-error The direct Bearer token source must provide a string.
    remoteApi({ from: state({ id: "bearer.invalid", initial: 1 }), bearer: true });
    // @ts-expect-error This option requires a source.
    remoteApi({ bearer: true });
  }
  const readData = client.query(read);
  const save = client.mutation(write);
  const staticData = remoteApi({ bearer: "static", fetch: send }).query(read);
  const explicitData = remoteApi({
    bearer: "ignored",
    headers: { Authorization: "Custom value" },
    fetch: send,
  }).query(read);
  try {
    await readData.refresh();
    token.set("second");
    await save.run({});
    assert.equal(readData.data(), undefined);
    await explicitSource.refresh();
    await projectedData.refresh();
    token.set("");
    await readData.refresh();
    await staticData.refresh();
    await explicitData.refresh();
    assert.deepEqual(requests, [
      "Bearer first", "Bearer second", "Bearer second", "Bearer SECOND", null, "Bearer static", "Custom value",
    ]);
  } finally {
    readData.dispose();
    save.dispose();
    projectedData.dispose();
    explicitSource.dispose();
    staticData.dispose();
    explicitData.dispose();
    token.dispose();
  }
});

test("page operations use only route parameters declared by the contract", async () => {
  const input = s.object({ id: s.string() });
  const read = operationContract({ id: "route.read", input, output: s.string() });
  const localized = s.object({ id: s.string(), locale: s.string() });
  const detail = operationContract({ id: "route.detail", input: localized, output: s.string() });
  const ranked = operationContract({
    id: "route.ranked",
    input: s.object({ id: s.string(), rank: s.int(), limit: s.int().optional(), active: s.boolean() }),
    output: s.string(),
  });
  const write = operationContract({ id: "route.write", input, output: s.string() });
  const publish = operationContract({ id: "route.publish", input: localized, output: s.string() });
  const source = state({ id: "route.source", initial: "Workspace" });
  const requests: unknown[] = [];
  const remote = remoteApi({
    from: source,
    headers: () => ({}),
    fetch: async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: true, value: "Ready" });
    },
  });
  const calls: unknown[] = [];
  const cacheKeys: string[] = [];
  const cachedQueries: RemoteQuery<typeof read>[] = [];
  const projectedQueries: RemoteQuery<typeof detail>[] = [];
  const client = new Proxy(remote, {
    get(target, key) {
      const method = Reflect.get(target, key);
      return (contract: typeof read | typeof detail | typeof ranked, options: { params: unknown; input?: unknown }) => {
        if (!options.input) calls.push(contract.input.parse(options.params));
        return method(contract, options);
      };
    },
  });
  const page = pageView("route.page", ({ bind, query, mutation }) => {
    query(client, read);
    const scoped = bind(client);
    cachedQueries.push(scoped.query(read, {
      cache: true,
      key: (owner) => {
        if (false) {
          // @ts-expect-error The cache key receives the string source.
          owner.toFixed();
        }
        const key = owner.toLowerCase();
        cacheKeys.push(key);
        return key;
      },
    }));
    const details = scoped.query(detail, { params: { locale: "uk" } });
    assert.equal(details.id, "route.page.route.detail.query");
    projectedQueries.push(scoped.query(detail, {
      id: "route.detail.projected",
      input: (owner) => {
        if (false) {
          // @ts-expect-error The input projection receives the string source.
          owner.toFixed();
        }
        const locale = owner.toLowerCase();
        return owner === "Workspace" ? { locale } : { locale, id: "override" };
      },
    }));
    projectedQueries.push(scoped.query(detail, { id: "route.detail.field", input: "locale" }));
    scoped.query(ranked, { params: { rank: 7 }, key: true });
    scoped.query(ranked, { id: "route.ranked.from-path" });
    scoped.mutation(ranked, { id: "route.ranked.write" });
    query(client, ranked);
    mutation(client, ranked, { id: "route.ranked.direct-write" });
    const keyed = scoped.mutation(write, { id: "route.write.default", key: "id" });
    assert.equal(keyed.id, "route.write.default");
    assert.equal(keyed.pending("route"), false);
    if (false) {
      // @ts-expect-error The selected input field contains a string key.
      keyed.pending(1);
      // @ts-expect-error The route does not supply the required locale.
      scoped.query(detail, { cache: true });
      // @ts-expect-error An input projection still supplies required non-route fields.
      scoped.query(detail, { input: () => ({}) });
      // @ts-expect-error An ID projection leaves the required locale missing.
      scoped.query(detail, { input: "id" });
      // @ts-expect-error The string source cannot supply an integer rank.
      scoped.query(ranked, { input: "rank" });
    }
    const localizedWrite = scoped.mutation(publish, { key: "id", params: { locale: "uk" } });
    if (false) {
      // @ts-expect-error The direct binding also requires locale.
      localizedWrite.for("route");
    }
    scoped.mutation(publish, {
      id: "route.publish.override",
      params: { id: "override", locale: "uk" },
    });
    mutation(client, write, { params: { id: "explicit" } });
    return jsx("div", {});
  }, { owner: "workspace", id: "route", rank: "2", limit: "10", active: "false" });

  assert.deepEqual(calls, [
    { id: "route" },
    { id: "route" },
    { id: "route", locale: "uk" },
    { id: "route", rank: 7, limit: 10, active: false },
    { id: "route", rank: 2, limit: 10, active: false },
    { id: "route", rank: 2, limit: 10, active: false },
    { id: "route", rank: 2, limit: 10, active: false },
    { id: "route", rank: 2, limit: 10, active: false },
    { id: "route" },
    { id: "route", locale: "uk" },
    { id: "override", locale: "uk" },
    { id: "explicit" },
  ]);
  assert.equal(page.owned?.length, 14);
  await cachedQueries[0].refresh();
  assert.ok(cacheKeys.includes("workspace"));
  assert.equal(cachedQueries[0].data(), "Ready");
  await projectedQueries[0].refresh();
  await projectedQueries[1].refresh();
  source.set("UK");
  await projectedQueries[0].refresh();
  assert.deepEqual(requests, [
    { id: "route" },
    { id: "route", locale: "workspace" },
    { id: "route", locale: "Workspace" },
    { id: "override", locale: "uk" },
  ]);
  for (const node of page.owned ?? []) node.dispose();
  source.dispose();
});

test("page entity bindings update only the captured record and owner", async () => {
  const input = s.object({ id: s.string() });
  const output = s.object({ id: s.string(), owner: s.string(), revision: s.int() });
  const read = operationContract({ id: "entity.read", input, output });
  const write = operationContract({ id: "entity.write", input, output });
  const wrapped = operationContract({ id: "entity.wrapped", input, output: s.object({ record: output }) });
  const otherRead = operationContract({ id: "other-entity.read", input, output });
  const otherWrite = operationContract({ id: "other-entity.write", input, output });
  const unregisteredRead = operationContract({ id: "unregistered-entity.read", input, output });
  const owner = state({ id: "entity.owner", initial: "alice" });
  const entity = entityUpdates({
    read,
    key: (row) => [row.owner, row.id],
    revision: (row) => row.revision,
  });
  const other = entityUpdates({
    read: otherRead,
    key: (row) => [row.owner, row.id],
    revision: (row) => row.revision,
  });
  let release: (() => void) | undefined;
  let releaseRead: (() => void) | undefined;
  let delay = false;
  let wrappedRevision = 1;
  const client = remoteApi({
    bearer: owner,
    key: true,
    writes: [entity.writes([write], []), other.writes([otherWrite], [])],
    async fetch(url, init) {
      const { id } = input.parse(JSON.parse(String(init?.body)));
      const owner = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "");
      const reading = String(url).endsWith(read.id);
      if (reading && owner === "alice")
        await new Promise<void>((resolve) => { releaseRead = resolve; });
      if (!reading && delay) await new Promise<void>((resolve) => { release = resolve; });
      if (String(url).endsWith(wrapped.id))
        return Response.json({ ok: true, value: { record: { id, owner, revision: wrappedRevision } } });
      return Response.json({ ok: true, value: { id, owner, revision: reading ? 1 : 2 } });
    },
  });
  const queries: RemoteQuery<typeof read>[] = [];
  const writes: Array<{ run(input: { id: string }): Promise<unknown> }> = [];
  const page = pageView("entity.page", ({ bind }) => {
    const scoped = bind(client);
    const binding = scoped.entity(read);
    if (false) {
      // @ts-expect-error The write belongs to the other entity, even with identical schemas.
      binding.mutation(otherWrite);
      // @ts-expect-error No entity declares this read operation.
      scoped.entity(unregisteredRead);
      const keyed = binding.mutation(write, { key: "id" });
      keyed.pending("first");
      // @ts-expect-error The declared key field is a string.
      keyed.pending(1);
    }
    queries.push(binding.query);
    writes.push(binding.mutation(write));
    writes.push(scoped.mutation(wrapped, {
      updateFrom: { record: entity.fromResponse(entity.record(binding.query)) },
    }));
    return jsx("div", {});
  }, { id: "first" });
  const [detail] = queries;
  const [save, saveWrapped] = writes;
  try {
    const firstRead = detail.refresh();
    await save.run({ id: "first" });
    assert.ok(releaseRead);
    releaseRead();
    await firstRead;
    assert.deepEqual(detail.data(), { id: "first", owner: "alice", revision: 2 });
    await save.run({ id: "other" });
    assert.deepEqual(detail.data(), { id: "first", owner: "alice", revision: 2 });
    await saveWrapped.run({ id: "first" });
    assert.deepEqual(detail.data(), { id: "first", owner: "alice", revision: 2 });
    wrappedRevision = 3;
    await saveWrapped.run({ id: "other" });
    assert.deepEqual(detail.data(), { id: "first", owner: "alice", revision: 2 });
    await saveWrapped.run({ id: "first" });
    assert.deepEqual(detail.data(), { id: "first", owner: "alice", revision: 3 });

    delay = true;
    const originalOwnerWrite = save.run({ id: "first" });
    owner.set("bob");
    await detail.refresh();
    assert.ok(release);
    release();
    await originalOwnerWrite;
    assert.deepEqual(detail.data(), { id: "first", owner: "bob", revision: 1 });
  } finally {
    releaseRead?.();
    release?.();
    for (const node of page.owned ?? []) node.dispose();
    owner.dispose();
  }
});

test("affected queries reread only the active captured partition", async () => {
  const input = s.object({});
  const cartRead = operationContract({ id: "affected.cart", input, output: s.string() });
  const stockRead = operationContract({ id: "affected.stock", input, output: s.int() });
  const checkout = operationContract({ id: "affected.checkout", input, output: s.string() });
  const owner = state({ id: "affected.owner", initial: "first" });
  const reads: string[] = [];
  let finishCheckout: (() => void) | undefined;
  const client = remoteApi({
    bearer: owner,
    async fetch(url, init) {
      const target = String(url).split("/").at(-1);
      const bearer = new Headers(init?.headers).get("authorization");
      if (target === checkout.id) {
        await new Promise<void>((resolve) => { finishCheckout = resolve; });
        return Response.json({ ok: true, value: "created" });
      }
      reads.push(`${target} ${bearer}`);
      return Response.json({ ok: true, value: target === cartRead.id ? bearer : 1 });
    },
  });
  const cart = client.query(cartRead, { cache: true, partition: (owner) => owner });
  const stock = client.query(stockRead, { cache: true, partition: () => "catalog", key: () => "stock" });
  const save = client.mutation(checkout, { affects: [cart, stock] });
  try {
    cart.activate();
    stock.activate();
    await Promise.all([cart.refresh(), stock.refresh()]);
    assert.equal(cart.data(), "Bearer first");

    const pending = save.run({});
    owner.set("second");
    await Promise.all([cart.refresh(), stock.refresh()]);
    assert.equal(cart.data(), "Bearer second");
    reads.length = 0;
    assert.ok(finishCheckout);
    finishCheckout();
    assert.equal((await pending).ok, true);
    assert.deepEqual(reads, ["affected.stock Bearer second"]);
    assert.equal(cart.data(), "Bearer second");

    owner.set("first");
    assert.equal(cart.data(), undefined);
    await cart.refresh();
    assert.equal(cart.data(), "Bearer first");
  } finally {
    finishCheckout?.();
    save.dispose();
    cart.dispose();
    stock.dispose();
    owner.dispose();
  }
});

test("refresh signals invalidate cached variants only in the current partition", async () => {
  const list = operationContract({
    id: "refresh-on.list",
    input: s.object({ filter: s.string() }),
    output: s.string(),
  });
  const selection = state({ id: "refresh-on.selection", initial: { owner: "first", filter: "open" } });
  const changed = state({ id: "refresh-on.changed", initial: 0 });
  let revision = 1;
  const reads: string[] = [];
  const client = remoteApi({
    from: selection,
    bearer: ({ owner }) => owner,
    async fetch(_url, init) {
      const actor = new Headers(init?.headers).get("authorization");
      const { filter } = list.input.parse(JSON.parse(String(init?.body)));
      reads.push(`${actor} ${filter}`);
      return Response.json({ ok: true, value: `${actor} ${filter} v${revision}` });
    },
  });
  const rows = client.query(list, {
    cache: true,
    partition: ({ owner }) => owner,
    input: ({ filter }) => ({ filter }),
    refreshOn: changed,
  });
  try {
    rows.activate();
    await rows.refresh();
    selection.set({ owner: "first", filter: "closed" });
    await rows.refresh();
    selection.set({ owner: "second", filter: "open" });
    await rows.refresh();
    selection.set({ owner: "first", filter: "open" });
    await rows.refresh();

    reads.length = 0;
    revision = 2;
    changed.set(1);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(reads, ["Bearer first open"]);
    assert.equal(rows.data(), "Bearer first open v2");

    selection.set({ owner: "first", filter: "closed" });
    assert.equal(rows.data(), undefined);
    selection.set({ owner: "second", filter: "open" });
    assert.equal(rows.data(), "Bearer second open v1");

    rows.dispose();
    reads.length = 0;
    changed.set(2);
    await tick();
    assert.deepEqual(reads, []);
  } finally {
    rows.dispose();
    changed.dispose();
    selection.dispose();
  }
});

test("refresh signals retry a fault once and leave a repeated failure visible", async () => {
  const read = operationContract({ id: "refresh-retry.read", input: s.object({}), output: s.string() });
  const changed = state({ id: "refresh-retry.changed", initial: 0 });
  let reads = 0;
  let failures = 0;
  let status: number | undefined;
  let plainResponse = false;
  const rows = query(read, {
    refreshOn: changed,
    async fetch() {
      reads++;
      if (failures > 0) {
        failures--;
        if (plainResponse) return new Response("Unauthorized", { status });
        if (status) return Response.json({ ok: false, fault: { code: "TEST_FAULT" } }, { status });
        throw new Error("Offline");
      }
      return Response.json({ ok: true, value: `Read ${reads}` });
    },
  });
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  try {
    rows.activate();
    await settle();
    assert.equal(rows.data(), "Read 1");
    failures = 1;
    changed.set(1);
    await settle();
    assert.equal(rows.data(), "Read 3");
    assert.equal(rows.error(), undefined);

    failures = 3;
    changed.set(2);
    await settle();
    assert.equal(reads, 5);
    assert.equal(failures, 1);
    assert.equal(rows.result()?.kind, "fault");
    assert.equal(rows.data(), "Read 3");

    status = 503;
    changed.set(3);
    await settle();
    assert.equal(reads, 7);
    assert.equal(rows.data(), "Read 7");

    failures = 2;
    status = 401;
    changed.set(4);
    await settle();
    assert.equal(reads, 8);
    assert.equal(failures, 1);
    assert.deepEqual(rows.result(), { ok: false, kind: "fault", fault: { code: "TEST_FAULT", status: 401 } });
    assert.equal(rows.data(), "Read 7");

    plainResponse = true;
    failures = 2;
    changed.set(5);
    await settle();
    assert.equal(reads, 9);
    assert.equal(failures, 1);
    assert.deepEqual(rows.result(), { ok: false, kind: "fault", fault: { code: "REMOTE_FAULT", status: 401 } });
  } finally {
    rows.dispose();
    changed.dispose();
  }
});

test("mutation updates can copy a response field into state", async () => {
  const write = operationContract({
    id: "selection.write",
    input: s.object({}),
    output: s.object({ id: s.string(), count: s.int() }),
  });
  const selected = state({ id: "selection.id", initial: "" });
  const count = state({ id: "selection.count", initial: "" });
  if (false) {
    const rows = query(operationContract({
      id: "selection.rows",
      input: s.object({}),
      output: s.array(s.string()),
    }));
    // @ts-expect-error One mutation response cannot replace the complete list.
    mutation(write, { update: rows });
    // @ts-expect-error The response does not contain an email.
    mutation(write, { update: setFrom(selected, "email") });
    // @ts-expect-error The response count cannot be written to string state.
    mutation(write, { update: setFrom(count, "count") });
    // @ts-expect-error The response ID is not a complete list.
    mutation(write, { updateFrom: { id: rows } });
    // @ts-expect-error The response does not contain an email.
    mutation(write, { updateFrom: { email: rows } });
  }
  const save = mutation(write, {
    update: [setFrom(selected, "id"), setFrom(count, (output) => String(output.count))],
    fetch: async () => Response.json({ ok: true, value: { id: "first", count: 3 } }),
  });
  try {
    assert.equal((await save.run({})).ok, true);
    assert.equal(selected(), "first");
    assert.equal(count(), "3");
  } finally {
    save.dispose();
    selected.dispose();
    count.dispose();
  }
});

test("entity response fields share revisions across mutations without blocking other fields", async () => {
  const row = s.object({ id: s.string(), revision: s.int() });
  const input = s.object({});
  const first = operationContract({
    id: "entity-fields.first", input, output: s.object({ order: row, count: s.int() }),
  });
  const second = operationContract({
    id: "entity-fields.second", input, output: s.object({ order: row }),
  });
  const saved = state({ id: "entity-fields.order", initial: 0 });
  const count = state({ id: "entity-fields.count", initial: 0 });
  const order = entityUpdates({
    key: (value: Infer<typeof row>) => [value.id],
    revision: (value) => value.revision,
    update: [setFrom(saved, (value: Infer<typeof row>) => value.revision)],
  });
  let sendFirst!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { sendFirst = resolve; });
  const value = (revision: number) => ({ id: "same", revision });
  const start = mutation(first, {
    updateFrom: { order: order.fromResponse(), count: setFrom(count, (confirmed: number) => confirmed) },
    fetch: () => pending,
  });
  const finish = mutation(second, {
    updateFrom: { order: order.fromResponse() },
    fetch: async () => Response.json({ ok: true, value: { order: value(2) } }),
  });
  if (false) {
    // @ts-expect-error The count field does not contain an order.
    mutation(first, { updateFrom: { count: order.fromResponse() } });
  }
  try {
    const older = start.run({});
    assert.equal((await finish.run({})).ok, true);
    sendFirst(Response.json({ ok: true, value: { order: value(1), count: 8 } }));
    assert.equal((await older).ok, true);
    assert.equal(saved(), 2);
    assert.equal(count(), 8);
  } finally {
    start.dispose();
    finish.dispose();
    saved.dispose();
    count.dispose();
  }
});

test("list reconciliation preserves a newer row before evaluating membership", async () => {
  const input = s.object({});
  const row = s.object({ id: s.string(), revision: s.int(), active: s.boolean() });
  const read = operationContract({ id: "revision-list.read", input, output: row.array() });
  const write = operationContract({ id: "revision-list.write", input: row, output: row });
  const current = { id: "first", revision: 2, active: true };
  const client = remoteApi({
    fetch: async (url, init) => Response.json({
      ok: true,
      value: String(url).endsWith(read.id) ? [current] : JSON.parse(String(init?.body)),
    }),
  });
  const rows = client.query(read, { cache: true, partition: () => "owner" });
  const save = client.mutation(write, {
    update: rows.reconcileBy("id", {
      includes: ({ active }) => active,
      revision: ({ revision }) => revision,
    }),
  });
  try {
    await rows.refresh();
    assert.equal((await save.run({ ...current, revision: 1, active: false })).ok, true);
    assert.deepEqual(rows.data(), [current]);
    assert.equal((await save.run({ ...current, revision: 3, active: false })).ok, true);
    assert.deepEqual(rows.data(), []);
  } finally {
    save.dispose();
    rows.dispose();
  }
});

test("standalone queries accept fixed contract params", async () => {
  const read = operationContract({
    id: "fixed.read",
    input: s.object({ id: s.string() }),
    output: s.string(),
  });
  if (false) {
    // @ts-expect-error The required input must be supplied.
    query(read, {});
    // @ts-expect-error The contract requires a string ID.
    query(read, { params: { id: 1 } });
    // @ts-expect-error Choose fixed params or an input projection.
    query(read, { params: { id: "first" }, input: () => ({ id: "second" }) });
  }

  const requests: unknown[] = [];
  const result = query(read, {
    params: { id: "first" },
    fetch: async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: true, value: "Ready" });
    },
  });
  try {
    await result.refresh();
    await result.refresh();
    assert.deepEqual(requests, [{ id: "first" }, { id: "first" }]);
    assert.equal(result.data(), "Ready");
  } finally {
    result.dispose();
  }
});

test("standalone queries infer the input projection from reactive sources", async () => {
  const read = operationContract({
    id: "projected.read",
    input: s.object({ id: s.string(), rank: s.int() }),
    output: s.int(),
  });
  const id = state({ id: "projected.id", initial: "FIRST" });
  const rank = state({ id: "projected.rank", initial: 1 });
  if (false) {
    // @ts-expect-error A field shorthand cannot also supply the required rank.
    query(read, { from: id, input: "id" });
  }
  const requests: unknown[] = [];
  const result = query(read, {
    from: [id, rank],
    cache: true,
    key: (id, rank) => {
      if (false) {
        // @ts-expect-error The first key argument comes from the string source.
        id.toFixed();
      }
      return `${id.toLowerCase()}:${rank.toFixed()}`;
    },
    input: (id, rank) => {
      if (false) {
        // @ts-expect-error The first source provides a string.
        id.toFixed();
        // @ts-expect-error The second source provides a number.
        rank.toLowerCase();
      }
      return { id: id.toLowerCase(), rank: rank + 1 };
    },
    fetch: async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: true, value: requests.length });
    },
  });
  try {
    await result.refresh();
    id.set("first");
    assert.equal(result.data(), 1);
    id.set("SECOND");
    rank.set(5);
    assert.equal(result.data(), undefined);
    await result.refresh();
    assert.deepEqual(requests, [{ id: "first", rank: 2 }, { id: "second", rank: 6 }]);
    assert.equal(result.data(), 2);
  } finally {
    result.dispose();
    id.dispose();
    rank.dispose();
  }
});

test("standalone queries can use one source as their complete input", async () => {
  const read = operationContract({
    id: "source.read",
    input: s.object({ id: s.string() }),
    output: s.string(),
  });
  const params = state({ id: "source.params", initial: { id: "first" } });
  if (false) {
    // @ts-expect-error A direct input requires a source.
    query(read, { input: true });
    // @ts-expect-error A direct input takes one signal, not an array.
    query(read, { from: [params], input: true });
    // @ts-expect-error The signal must contain the full contract input.
    query(read, { from: state({ id: "source.invalid", initial: "first" }), input: true });
  }

  const result = query(read, {
    from: params,
    input: true,
    key: true,
    fetch: async (_url, init) => {
      const { id } = JSON.parse(String(init?.body));
      return Response.json({ ok: true, value: id });
    },
  });
  try {
    await result.refresh();
    assert.equal(result.data(), "first");
    params.set({ id: "second" });
    assert.equal(result.data(), undefined);
    await result.refresh();
    assert.equal(result.data(), "second");
  } finally {
    result.dispose();
    params.dispose();
  }
});

test("remote client queries can use their source as complete input inside and outside pages", async () => {
  const read = operationContract({
    id: "client-source.read",
    input: s.object({ id: s.string(), locale: s.string().optional() }),
    output: s.string(),
  });
  const params = state({ id: "client-source.params", initial: { id: "first" } });
  const paramsId = state({ id: "client-source.id", initial: "third" });
  const requests: unknown[] = [];
  const send: typeof fetch = async (_url, init) => {
    const input = JSON.parse(String(init?.body));
    requests.push(input);
    return Response.json({ ok: true, value: input.id });
  };
  const client = remoteApi({ from: params, fetch: send });
  if (false) {
    // @ts-expect-error A direct input must supply the required ID.
    remoteApi({ from: state({ id: "client-source.invalid", initial: {} }) }).query(read, { input: true });
  }

  const result = client.query(read, { input: true });
  const page = pageView("client-source.page", ({ bind }) => {
    bind(client).query(read, { input: true });
    bind(remoteApi({ from: paramsId, fetch: send })).query(read, { input: "id", id: "client-source.field" });
    return jsx("div", {});
  }, { id: "route-id", locale: "uk" });
  const [bound, field] = page.owned as readonly RemoteQuery<typeof read>[];
  try {
    assert.equal(bound.id, "client-source.page.client-source.read.query");
    await result.refresh();
    params.set({ id: "second" });
    await bound.refresh();
    await field.refresh();
    assert.deepEqual(requests, [{ id: "first" }, { id: "second" }, { id: "third" }]);
    assert.equal(bound.data(), "second");
    assert.equal(field.data(), "third");
  } finally {
    result.dispose();
    bound.dispose();
    field.dispose();
    params.dispose();
    paramsId.dispose();
  }
});

test("standalone query caches default to source-derived keys", async () => {
  const read = operationContract({
    id: "cached.read",
    input: s.object({ id: s.string() }),
    output: s.int(),
  });
  const id = state({ id: "cached.id", initial: "first" });
  let reads = 0;
  const result = query(read, {
    from: id,
    input: "id",
    cache: true,
    fetch: async () => Response.json({ ok: true, value: ++reads }),
  });
  try {
    await result.refresh();
    id.set("second");
    assert.equal(result.data(), undefined);
    await result.refresh();
    assert.equal(result.data(), 2);
    id.set("first");
    const pending = result.refresh();
    assert.equal(result.data(), 1);
    await pending;
    assert.equal(result.data(), 3);
  } finally {
    result.dispose();
    id.dispose();
  }
});

test("query selections react to data and share the query lifetime", async () => {
  const read = operationContract({
    id: "rows.read",
    input: s.object({}),
    output: s.array(s.string()),
  });
  const index = state({ id: "rows.index", initial: 0 });
  const fallback = state({ id: "rows.fallback", initial: "empty" });
  let reads = 0;
  const rows = query(read, {
    fetch: async () => {
      reads++;
      return Response.json({ ok: true, value: ["first", "second"] });
    },
  });
  try {
    if (false) {
      // @ts-expect-error The fallback must match the data type.
      rows.dataOr(0);
      // @ts-expect-error The query rows do not have an id field.
      rows.findById("first");
      // @ts-expect-error The query rows do not have an id field.
      rows.insertBy();
      // @ts-expect-error The query rows do not have an id field.
      rows.replaceBy();
    }
    assert.throws(() => rows.select("size", () => {
      throw new Error("invalid selector");
    }), /invalid selector/);
    const size = rows.select("size", (data) => data?.length ?? 0);
    const current = rows.select("current", [index, fallback], (data, index, fallback) =>
      data?.[index] ?? fallback,
    );
    rows.select("3", () => null);
    const first = rows.select((data) => data?.[0]);
    const selected = rows.select([index, fallback], (data, index, fallback) =>
      data?.[index] ?? fallback,
    );
    assert.equal(size.id, "rows.read.query.select.size");
    assert.equal(first.id, "rows.read.query.select.4");
    assert.equal(selected.id, "rows.read.query.select.5");
    const withFallback = rows.dataOr(["fallback"]);
    assert.deepEqual(withFallback(), ["fallback"]);
    assert.equal(first(), undefined);
    assert.equal(selected(), "empty");
    assert.equal(size(), 0);
    assert.equal(current(), "empty");
    assert.equal(rows.data(), undefined);
    await rows.refresh();
    assert.equal(size(), 2);
    assert.equal(current(), "first");
    assert.deepEqual(withFallback(), ["first", "second"]);
    index.set(1);
    await tick();
    assert.equal(current(), "second");
    assert.equal(first(), "first");
    assert.equal(selected(), "second");
    assert.equal(reads, 1);
    assert.deepEqual(rows.data(), ["first", "second"]);
    rows.dispose();
    assert.throws(() => size.subscribe(() => {}), /Disposed derived/);
    assert.throws(() => withFallback.subscribe(() => {}), /Disposed derived/);
    assert.equal(index._children.size, 0);
    assert.equal(fallback._children.size, 0);
    assert.throws(() => rows.select("again", () => 0), /Disposed query/);
  } finally {
    rows.dispose();
    index.dispose();
    fallback.dispose();
  }
});

test("mutation field validation shares one reactive value per field", async () => {
  const write = operationContract({
    id: "fields.write",
    input: s.object({
      quantity: s.int({ min: 0.5, max: 9.5 }),
      price: s.number({ min: 0.25 }).optional(),
      rate: s.literal(0.25).optional(),
      email: s.email().optional(),
      title: s.string({ max: 80 }).optional(),
      ownerId: s.uuid().optional(),
    }),
    output: s.int(),
    errors: { EMAIL_EXISTS: 409, CONFLICT: 409 },
  });
  let failure: "EMAIL_EXISTS" | "CONFLICT" | undefined;
  const save = mutation(write, {
    fieldErrors: { email: "EMAIL_EXISTS" },
    fetch: async () => failure
      ? Response.json({ ok: false, kind: "business_error", error: failure }, { status: 409 })
      : Response.json({ ok: true, value: 1 }),
  });
  try {
    const invalid = save.invalidField("quantity");
    assert.equal(save.with("quantity", 1).action, save);
    assert.equal(save.with({ quantity: 1 }).action, save);
    if (false) {
      // @ts-expect-error The bound quantity must be a number.
      save.with("quantity", "1");
      // @ts-expect-error The binding must refer to an input field.
      save.with("missing", 1);
    }
    assert.equal(save.invalidField("quantity"), invalid);
    const { quantity, email } = save.fieldsFor("quantity", "email");
    const selection = s.object({ quantity: s.string(), email: s.string() });
    const selected = save.fieldsFor(selection);
    assert.deepEqual(Object.keys(selected), ["quantity", "email"]);
    assert.deepEqual(selected.quantity.input, quantity.input);
    assert.equal(selected.email.invalid, email.invalid);
    if (false) {
      // @ts-expect-error Only contract input fields can be requested.
      save.fieldsFor("quantity", "missing");
      // @ts-expect-error A selector can only name fields from the mutation input.
      save.fieldsFor(s.object({ missing: s.string() }));
    }
    assert.equal(quantity.invalid, invalid);
    assert.deepEqual(quantity.input, {
      name: "quantity", "aria-invalid": invalid, required: true, type: "number", min: 1, max: 9, step: 1,
    });
    const { input: price } = save.field("price");
    assert.equal(price.required, false);
    assert.equal(price.min, 0.25);
    assert.equal(price.step, "any");
    const { input: rate } = save.field("rate");
    assert.equal(rate.type, "number");
    assert.equal(rate.min, 0.25);
    assert.equal(rate.max, 0.25);
    assert.equal(rate.step, "any");
    assert.equal(email.input.type, "email");
    assert.equal(email.invalid, save.field("email").invalid);
    const { input: ownerId } = save.field("ownerId");
    assert.equal(ownerId.type, "text");
    assert.ok(ownerId.pattern);
    const uuid = new RegExp(`^(?:${ownerId.pattern})$`, "v");
    assert.equal(uuid.test("ABCDEF00-0000-4000-A000-000000000001"), true);
    assert.equal(uuid.test(" ABCDEF00-0000-4000-A000-000000000001 "), true);
    assert.equal(uuid.test("ABCDEF00-0000-4000-A000-00000000000G"), false);
    const messages = { invalid: "Invalid email", failed: "Email exists" };
    const sharedMessage = "Check the email address";
    assert.equal(email.errorMessage(messages), undefined);
    assert.equal(email.errorMessage(sharedMessage), undefined);
    await assert.rejects(save.run({ quantity: 1, email: "invalid" }));
    assert.equal(email.errorMessage(messages), "Invalid email");
    assert.equal(email.errorMessage(sharedMessage), sharedMessage);
    assert.equal(save.field("title").input.maxlength, 80);
    assert.equal(invalid(), false);
    await assert.rejects(save.run({ quantity: 0 }));
    assert.equal(save.invalid("quantity"), true);
    assert.equal(invalid(), true);
    await save.run({ quantity: 1 });
    assert.equal(invalid(), false);
    failure = "CONFLICT";
    await save.run({ quantity: 1 });
    assert.equal(email.invalid(), false);
    assert.equal(email.failed(), false);
    failure = "EMAIL_EXISTS";
    await save.run({ quantity: 1 });
    assert.equal(email.invalid(), true);
    assert.equal(email.failed(), true);
    assert.equal(email.errorMessage(messages), "Email exists");
    assert.equal(selected.email.errorMessage(messages), "Email exists");
    assert.equal(email.errorMessage(sharedMessage), sharedMessage);
    assert.equal(email.errorMessage({ invalid: "Invalid email" }), undefined);
    assert.equal(quantity.failed(), false);
    assert.equal(save.invalid("email"), false);
    assert.equal(invalid(), false);
    failure = undefined;
    await save.run({ quantity: 1 });
    assert.equal(email.invalid(), false);
    assert.equal(email.failed(), false);
    save.dispose();
    assert.throws(() => invalid.subscribe(() => {}), /Disposed derived/);
  } finally {
    save.dispose();
  }
});

test("named forms normalize blank optional fields and read enabled checkboxes", async () => {
  const write = operationContract({
    id: "preferences.write",
    input: s.object({
      checked: s.boolean(),
      unchecked: s.boolean(),
      disabled: s.boolean().optional(),
      choice: s.boolean(),
      accepted: s.literal(true),
      optionalConsent: s.literal(true).optional(),
      declined: s.literal(false),
      quantity: s.int().optional(),
      contact: s.email().optional(),
      note: s.string().optional(),
      channel: s.literal("web").optional(),
      confirmed: s.literal("yes+?"),
      empty: s.literal(""),
      spaced: s.literal(" ").optional(),
      labels: s.literal(" tag ").array(),
      requiredCount: s.int(),
      counts: s.int().array(),
      flags: s.boolean().array(),
    }),
    output: s.boolean(),
  });
  const NativeFormData = FormData;
  let quantity = "";
  let requiredCount = "1";
  let secondCount = "2e1";
  let choice = "false";
  let secondFlag = "false";
  const validity = { badInput: false };
  class FieldsFormData extends NativeFormData {
    constructor() {
      super();
      this.set("checked", "true");
      this.set("choice", choice);
      this.set("accepted", "on");
      this.set("quantity", quantity);
      this.set("contact", " ");
      this.set("note", "");
      this.set("channel", " ");
      this.set("confirmed", "yes+?");
      this.set("empty", "");
      this.set("spaced", " ");
      this.append("labels", " tag ");
      this.set("requiredCount", requiredCount);
      this.append("counts", " 1 ");
      this.append("counts", secondCount);
      this.append("flags", "true");
      this.append("flags", secondFlag);
    }
  }
  const requests: unknown[] = [];
  const save = mutation(write, {
    resetOnSuccess: false,
    fetch: async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: true, value: true });
    },
  });
  globalThis.FormData = FieldsFormData;
  try {
    const checkbox = (
      name: "checked" | "unchecked" | "disabled" | "accepted" | "declined" | "optionalConsent",
      checked: boolean,
      disabled = false,
    ) => ({
      ...save.field(name).input,
      localName: "input",
      checked,
      matches: (selector: string) => selector === ":disabled" && disabled,
    });
    const unchecked = checkbox("unchecked", false);
    assert.equal(unchecked.type, "checkbox");
    assert.equal(unchecked.required, undefined);
    const accepted = checkbox("accepted", true);
    const declined = checkbox("declined", false);
    const optionalConsent = checkbox("optionalConsent", false);
    assert.equal(accepted.required, true);
    assert.equal(declined.required, undefined);
    assert.equal(optionalConsent.required, undefined);
    assert.equal(save.field("channel").input.required, false);
    assert.equal(save.field("confirmed").input.required, true);
    const confirmedPattern = new RegExp(`^(?:${save.field("confirmed").input.pattern})$`, "v");
    assert.equal(confirmedPattern.test("  yes+?  "), true);
    assert.equal(confirmedPattern.test("yes"), false);
    assert.equal(save.field("empty").input.required, false);
    const form = {
      elements: [
        checkbox("checked", true),
        unchecked,
        accepted,
        declined,
        optionalConsent,
        checkbox("disabled", true, true),
        checkbox("checked", false, true),
        { localName: "input", type: "radio", name: "choice", matches: () => false },
        { localName: "input", name: "quantity", validity, matches: () => false },
      ],
    } as unknown as HTMLFormElement;
    const result = await save.submitForm!(form, { trace: { traceId: "checkbox-submit" } });
    assert.equal(result.ok, true);
    const expected = {
      checked: true, unchecked: false, choice: false, accepted: true, declined: false,
      note: "", confirmed: "yes+?", empty: "", spaced: " ",
      labels: [" tag "],
      requiredCount: 1, counts: [1, 20], flags: [true, false],
    };
    assert.deepEqual(requests, [expected]);

    validity.badInput = true;
    await assert.rejects(save.submitForm!(form, { trace: { traceId: "bad-number" } }));
    assert.equal(save.invalid("quantity"), true);
    validity.badInput = false;

    quantity = "0";
    optionalConsent.checked = true;
    await save.submitForm!(form, { trace: { traceId: "zero-number" } });
    assert.deepEqual(requests, [expected, { ...expected, quantity: 0, optionalConsent: true }]);

    choice = "yes";
    await assert.rejects(save.submitForm!(form, { trace: { traceId: "invalid-boolean-choice" } }));
    assert.equal(save.invalid("choice"), true);
    choice = "false";

    secondFlag = "yes";
    await assert.rejects(save.submitForm!(form, { trace: { traceId: "invalid-boolean-item" } }));
    assert.equal(save.invalid("flags"), true);
    secondFlag = "false";

    secondCount = "0x10";
    await assert.rejects(save.submitForm!(form, { trace: { traceId: "invalid-number-item" } }));
    assert.equal(save.invalid("counts"), true);
    secondCount = "2e1";

    requiredCount = "";
    await assert.rejects(save.submitForm!(form, { trace: { traceId: "blank-required-number" } }));
    assert.equal(save.invalid("requiredCount"), true);
    assert.equal(requests.length, 2);
  } finally {
    globalThis.FormData = NativeFormData;
    save.dispose();
  }
});

test("mutations can keep bound form values after a successful response", async () => {
  const write = operationContract({
    id: "draft.write",
    input: s.object({ title: s.string() }),
    output: s.string(),
  });
  for (const resetOnSuccess of [undefined, false]) {
    const save = mutation(write, {
      fields: { title: "" },
      resetOnSuccess,
      fetch: async () => Response.json({ ok: true, value: "Updated" }),
    });
    try {
      save.fields.title.set("Updated");
      assert.equal((await save.execute()).ok, true);
      assert.equal(save.fields.title(), resetOnSuccess === false ? "Updated" : "");
    } finally {
      save.dispose();
    }
  }
});

test("bound mutation inputs share keyed requests and outcomes", async () => {
  const write = operationContract({
    id: "row.write",
    expose: { web: true },
    input: s.object({ id: s.string() }),
    output: s.string(),
    errors: { CONFLICT: 409 },
  });
  const save = mutation(write, {
    key: "id",
    fetch: async (_url, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)), { id: "first" });
      return Response.json(
        { ok: false, kind: "business_error", error: "CONFLICT" },
        { status: 409 },
      );
    },
  });
  try {
    const first = save.for("first");
    const control = view({
      id: "row.control",
      template: () => jsx("div", {
        children: [
          jsx("button", { ...first.buttonProps }),
          jsx("button", { onClick: reactiveEvent(() => first.run(), () => first) }),
          jsx("button", { onClick: reactiveEvent(() => save.run({ id: "first" }), () => save) }),
        ],
      }),
    });
    assert.equal(compileArchitecture([control]).edges.filter(({ from, to, kind }) =>
      from.endsWith(".on:click") && to === save.id && kind === "TRIGGERS",
    ).length, 3);
    const same = save.for({ id: "first" });
    const other = save.for({ id: "other" });
    const request = first.run();
    assert.equal(same.run(), request);
    assert.equal(save.run({ id: "first" }), request);
    assert.equal(same.pending(), true);
    assert.equal(other.pending(), false);
    const result = await request;
    assert.equal(first.pending(), false);
    assert.equal(same.outcome()?.result, result);
    assert.equal(same.failed("CONFLICT"), true);
    assert.equal(other.outcome(), undefined);
  } finally {
    save.dispose();
  }
});

test("fullstack remote validates contracts, exposure, errors and trace continuity", async () => {
  const schema = s.object({ n: s.int() });
  const repo = resource({ id: "repo", open: () => 1 });
  const op = operation({
    id: "double",
    expose: { web: true },
    input: schema,
    output: s.int(),
    needs: { repo },
    errors: { NEGATIVE: { status: 422, details: s.object({ n: s.int() }) } },
    run: ({ input, fail }) =>
      input.n < 0 ? fail("NEGATIVE", { n: input.n }) : ok(input.n * 2),
  });
  const privateOp = operation({
    id: "private",
    input: schema,
    output: s.int(),
    run: () => ok(1),
  });
  const fault = operation({
    id: "fault",
    expose: { web: true },
    input: schema,
    output: s.int(),
    run() {
      throw Error("SUPER_SECRET_CONNECTION_STRING");
    },
  });
  const broken = operation({
    id: "broken",
    expose: { web: true },
    input: schema,
    output: s.int(),
    run: () => ok("wrong" as any),
  });
  const remote = remoteClient(op, { id: "browser.double" });
  const app = application({
    operations: [op, privateOp, fault, broken],
    web: { nodes: [remote] },
  });
  await app.compile();
  await app.start();
  const transport = internalTransport(app),
    fetcher: typeof fetch = async (input, init) =>
      transport(new Request(new URL(String(input), "http://localhost"), init));
  const traceId = crypto.randomUUID(),
    events: any[] = [];
  const options = {
    fetch: fetcher,
    trace: { traceId },
    telemetry: {
      emit(e: any) {
        events.push(e);
      },
    },
  };
  try {
    assert.deepEqual(await remoteCall(op, { n: 2 }, options), {
      ok: true,
      kind: "success",
      value: 4,
    });
    assert.equal(app.traces[0].id, traceId);
    assert.ok(app.traces[0].spans.some((s) => s.parentId === events[0].spanId));
    const business = await remoteCall(op, { n: -1 }, options);
    assert.equal(business.kind, "business_error");
    if (business.kind === "business_error") {
      assert.equal(business.error, "NEGATIVE");
      assert.equal(business.details.n, -1);
    }
    const invalid = await fetcher("/_arc/call/double", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"n":"wrong"}',
    });
    assert.equal(invalid.status, 400);
    assert.equal(
      (await remoteCall(privateOp, { n: 1 }, options)).kind,
      "fault",
    );
    const internal = await remoteCall(fault, { n: 1 }, options);
    assert.equal(internal.kind, "fault");
    assert.ok(!JSON.stringify(internal).includes("SUPER_SECRET"));
    assert.equal((await remoteCall(broken, { n: 1 }, options)).kind, "fault");
    const contract = operationContract({
      id: "double",
      expose: { web: true },
      input: schema,
      output: s.string(),
    });
    await assert.rejects(
      application({
        operations: [op],
        web: { nodes: [remoteClient(contract, { id: "bad" })] },
      }).compile(),
      /contract mismatch/,
    );
  } finally {
    await app.close();
  }
});

test("interaction joins browser action/remote/resource/binding and server spans in Stand", async () => {
  const { parseHTML } = await import("linkedom");
  const { action, binding, view, state, webApplication, tick } =
    await import("../framework/src/web/index.ts");
  const { remote, telemetryTransport } =
    await import("../framework/src/fullstack/client.ts");
  const { stand } = await import("../framework/src/stand.ts");
  let count = 0;
  const list = operation({
    id: "list",
    expose: { web: true },
    input: s.object({}),
    output: s.int(),
    run: () => ok(count),
  });
  const create = operation({
    id: "create",
    expose: { web: true },
    input: s.object({}),
    output: s.int(),
    run: () => ok(++count),
  });
  let app!: ReturnType<typeof application>;
  let transport!: (request: Request) => Promise<Response>;
  const fetcher: typeof fetch = async (input, init) =>
    transport(new Request(new URL(String(input), "http://localhost"), init));
  const data = remote(list, { id: "browser.list", fetch: fetcher });
  const mutation = remoteClient(create, {
    id: "browser.create",
    fetch: fetcher,
  });
  const add = action({
    id: "browser.add",
    needs: { mutation },
    invalidates: [data],
    run: (_, ctx) => mutation.call({}, ctx),
  });
  const text = binding({
      id: "browser.count",
      type: "text",
      sources: [data.data],
      format: (n) => String(n ?? 0),
    }),
    click = binding({
      id: "browser.click",
      type: "event",
      sources: [],
      handler: add,
    });
  const page = view({
    id: "browser.page",
    bindings: [text, click],
    setup({ document, bind }) {
      const root = document.createElement("div"),
        button = document.createElement("button"),
        label = document.createElement("span");
      button.textContent = "Add";
      bind(click, button);
      bind(text, label);
      root.append(button, label);
      return root;
    },
  });
  app = application({ operations: [list, create], web: { nodes: [page] } });
  await app.compile();
  await app.start();
  transport = internalTransport(app);
  const telemetry = telemetryTransport({ fetch: fetcher });
  const web = webApplication({ nodes: [page], telemetry });
  web.compile();
  web.start();
  const { document } = parseHTML('<div id="app"></div>');
  web.mount(page, document.querySelector("#app")! as unknown as Element);
  await new Promise((r) => setTimeout(r, 5));
  await telemetry.flush();
  app.browserEvents.length = 0;
  const traceId = crypto.randomUUID();
  await add.execute(undefined, { trace: { traceId } });
  await tick();
  await telemetry.flush();
  assert.equal(document.querySelector("span")!.textContent, "1");
  assert.ok(app.traces.filter((t) => t.id === traceId).length === 2);
  assert.ok(
    app.browserEvents.some(
      (e) => e.traceId === traceId && e.type === "binding.updated",
    ),
  );
  const response = await stand(app)(new Request("http://localhost/api/live"));
  const live = await response.json();
  const interaction = live.interactions.find((i: any) => i.traceId === traceId);
  assert.equal(interaction.server.length, 2);
  assert.ok(interaction.browser.some((e: any) => e.type === "action.started"));
  assert.ok(
    live.browserMetrics.some(
      (m: any) => m.id === "browser.add" && m.calls === 1,
    ),
  );
  assert.ok(
    live.browserMetrics.some(
      (m: any) => m.id === "browser.page" && m.updates > 0,
    ),
  );
  if (process.env.ARC_EVIDENCE === "1") {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(
      "docs/audit/fullstack-interaction.json",
      JSON.stringify(interaction, null, 2) + "\n",
    );
  }
  web.dispose();
  await telemetry.dispose();
  await app.close();
});

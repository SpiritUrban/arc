import { cp, mkdtemp, symlink, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const root = resolve("."),
  temp = await mkdtemp(join(tmpdir(), "arc-package-"));
try {
  const packed = JSON.parse(
    execFileSync(
      "npm",
      [
        "pack",
        "--workspace",
        "@arc/framework",
        "--ignore-scripts",
        "--json",
        "--pack-destination",
        temp,
      ],
      { cwd: root, encoding: "utf8" },
    ),
  );
  await writeFile(
    join(temp, "package.json"),
    '{"type":"module","private":true}',
  );
  execFileSync(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--offline",
      "--no-audit",
      "--no-fund",
      "--cache",
      join(temp, "cache"),
      join(temp, packed[0].filename),
    ],
    { cwd: temp, stdio: "pipe" },
  );
  await writeFile(
    join(temp, "app.mjs"),
    `import {application,resource,operation,s,ok} from '@arc/framework';
const db=resource({id:'offline-db',open(){throw Error('must not activate during graph')}});
export default application({operations:[operation({id:'ping',input:s.object({}),output:s.string(),needs:{db},run:()=>ok('pong')})]});`,
  );
  const graph = JSON.parse(
    execFileSync(
      process.execPath,
      ["node_modules/@arc/framework/arc.mjs", "graph"],
      {
        cwd: temp,
        encoding: "utf8",
        env: { ...process.env, ARC_APP: "app.mjs", NODE_OPTIONS: "" },
      },
    ),
  );
  assert.equal(graph.version, 3);
  assert.ok(graph.nodes.some((n) => n.id === "offline-db"));
  await writeFile(
    join(temp, "check.mjs"),
    `import {state} from '@arc/framework/web';import {remoteCall} from '@arc/framework/fullstack';import {compileArchitecture} from '@arc/framework/core';const local=state({id:'consumer.local',initial:1});if(compileArchitecture([local]).version!==3||typeof remoteCall!=='function')throw Error('subpath failure');local.dispose();import {application,operation,s,ok} from '@arc/framework';const app=application({operations:[operation({id:'ping',input:s.object({}),output:s.string(),run:()=>ok('pong')})]});await app.compile();await app.start();console.log(JSON.stringify(await app.execute('ping',{})));await app.close();`,
  );
  const output = execFileSync(process.execPath, ["check.mjs"], {
    cwd: temp,
    encoding: "utf8",
    env: { ...process.env, NODE_OPTIONS: "" },
  });
  assert.deepEqual(JSON.parse(output), { ok: true, value: "pong" });
  await writeFile(
    join(temp, "consumer.ts"),
    `import {operation,s,ok} from '@arc/framework';
operation({id:'typed',input:s.object({n:s.int()}),output:s.int(),errors:{MISSING:{status:404,details:s.object({id:s.uuid()})}},run({input,fail}){if(input.n===0)return fail('MISSING',{id:'00000000-0000-4000-8000-000000000001'});return ok(input.n)}});`,
  );
  await writeFile(
    join(temp, "consumer-effects.ts"),
    `import assert from 'node:assert/strict';
import { operationContract, s } from '@arc/framework/core';
import { entityUpdates, remoteApi } from '@arc/framework/fullstack';
import { state } from '@arc/framework/web';

const input = s.object({});
const readOrder = operationContract({ id: 'consumer.order', input, output: s.string() });
const readStock = operationContract({ id: 'consumer.stock', input, output: s.int() });
const checkout = operationContract({
  id: 'consumer.checkout',
  input,
  output: s.object({ order: s.string(), stock: s.int() }),
});
const restock = operationContract({ id: 'consumer.restock', input, output: s.int() });

export async function verifyEffects() {
  const reads: string[] = [];
  let failStock = false;
  const client = remoteApi({
    async fetch(url) {
      const operation = String(url).split('/').at(-1);
      if (operation === checkout.id)
        return Response.json({ ok: true, value: { order: 'created', stock: 7 } });
      if (operation === restock.id)
        return Response.json({ ok: true, value: 8 });
      if (operation === readOrder.id || operation === readStock.id) {
        reads.push(operation);
        if (operation === readStock.id && failStock) {
          failStock = false;
          return Response.json({ ok: false, fault: { code: 'UNAVAILABLE' } }, { status: 503 });
        }
        return Response.json({ ok: true, value: operation === readOrder.id ? 'draft' : 8 });
      }
      throw new Error('Unexpected operation: ' + operation);
    },
  });
  const order = client.query(readOrder, { cache: true, partition: () => 'owner' });
  const detail = client.query(readOrder, { id: 'consumer.detail', cache: true, refreshOnVisible: () => false });
  const changed = state({ id: 'consumer.stock-changed', initial: 0 });
  const stock = client.query(readStock, { cache: true, partition: () => 'catalog', refreshOn: changed });
  const orderUpdate = entityUpdates({ read: readOrder, key: () => ['order'], revision: () => 1, update: [order] });
  const place = client.mutation(checkout, {
    updateFrom: { order: orderUpdate.fromResponse(orderUpdate.record(detail)), stock: stock.merge((_, confirmed) => confirmed) },
  });
  const refresh = client.mutation(restock, { affects: [stock] });
  if (false) {
    // @ts-expect-error A string response field cannot update a number query.
    client.mutation(checkout, { updateFrom: { order: stock } });
    // @ts-expect-error The field is absent from the response contract.
    client.mutation(checkout, { updateFrom: { unknown: order } });
    // @ts-expect-error A number response field cannot update the order entity.
    client.mutation(checkout, { updateFrom: { stock: orderUpdate.fromResponse() } });
  }

  try {
    order.activate();
    detail.activate();
    stock.activate();
    await Promise.all([order.refresh(), detail.refresh(), stock.refresh()]);
    assert.equal(order.data(), 'draft');
    assert.equal(stock.data(), 8);
    reads.length = 0;

    assert.equal((await place.run({})).ok, true);
    assert.equal(order.data(), 'created');
    assert.equal(detail.data(), 'created');
    assert.equal(stock.data(), 7);
    assert.deepEqual(reads, []);

    assert.equal((await refresh.run({})).ok, true);
    assert.deepEqual(reads, [readStock.id]);

    await new Promise<void>((resolve) => setImmediate(resolve));
    reads.length = 0;
    failStock = true;
    changed.set(1);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(reads, [readStock.id, readStock.id]);
    assert.equal(stock.error(), undefined);
  } finally {
    refresh.dispose();
    place.dispose();
    stock.dispose();
    changed.dispose();
    detail.dispose();
    order.dispose();
  }
}
`,
  );
  await writeFile(
    join(temp, "consumer-view.tsx"),
    `import { operationContract, s } from '@arc/framework/core';
import { entityUpdates, remoteApi } from '@arc/framework/fullstack';
import { binding, pageView, state, view } from '@arc/framework/web';
const name=state({id:'consumer.name',initial:'ARC'});
const label=binding({id:'consumer.label',type:'text',sources:[name]});
function Heading({title}: {title: string}) { return <h1>{title}</h1>; }
export default view({id:'consumer.page',bindings:[label],template:()=>(
  <main><><Heading title="Welcome" /><p bind={label} /></></main>
)});

const input = s.object({ id: s.string() });
const output = s.object({ id: s.string(), owner: s.string(), revision: s.int() });
const read = operationContract({ id: 'item.read', input, output });
const update = operationContract({ id: 'item.update', input, output });
const unrelated = operationContract({ id: 'other.update', input, output });
const item = entityUpdates({
  read,
  key: ({ owner, id }) => [owner, id],
  revision: ({ revision }) => revision,
});
export const client = remoteApi({ writes: [item.writes([update], [])] });
export const detail = pageView('consumer.detail', ({ bind }) => {
  const { query, mutation } = bind(client).entity(read, { refreshOnVisible: () => name() === 'ARC' });
  const save = mutation(update, { key: 'id' });
  if (false) {
    // @ts-expect-error The matching schema does not register the operation.
    mutation(unrelated);
  }
  return <button {...save.for('item').buttonProps}>{query.data()?.id}</button>;
}, { id: 'item' });`,
  );
  execFileSync(
    process.execPath,
    [
      join(root, "node_modules/typescript/bin/tsc"),
      "--outDir",
      "dist",
      "--jsx",
      "react-jsxdev",
      "--jsxImportSource",
      "@arc/framework/web",
      "--strict",
      "--declaration",
      "--target",
      "ES2023",
      "--module",
      "NodeNext",
      "--moduleResolution",
      "NodeNext",
      "--typeRoots",
      join(root, "node_modules/@types"),
      "consumer.ts",
      "consumer-effects.ts",
      "consumer-view.tsx",
    ],
    { cwd: temp, stdio: "pipe" },
  );
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `import page, { detail } from './dist/consumer-view.js';
import { verifyEffects } from './dist/consumer-effects.js';
import {jsx} from '@arc/framework/web/jsx-runtime';
if(page.kind !== 'view' || detail.kind !== 'view' || typeof jsx !== 'function') throw Error('TSX runtime export failure');
await verifyEffects();`,
    ],
    { cwd: temp, stdio: "pipe", env: { ...process.env, NODE_OPTIONS: "" } },
  );
  console.log(
    "Packed ESM imports, CLI graph, strict TypeScript/TSX consumers, and mutation effects: passed",
  );
  // Supply the build peers from the root install so this check works offline.
  for (const peer of ["esbuild", "typescript"]) {
    await symlink(join(root, "node_modules", peer), join(temp, "node_modules", peer), "junction");
  }
  await cp(join(root, "examples/fullstack-tasks"), join(temp, "tasks"), { recursive: true });
  const manifest = JSON.parse(execFileSync(
    process.execPath,
    ["node_modules/@arc/framework/arc.mjs", "build"],
    {
      cwd: temp,
      encoding: "utf8",
      env: { ...process.env, ARC_APP: "tasks/app.ts", NODE_OPTIONS: "" },
    },
  ));
  const runtimeInputs = manifest.inputs
    .map((input) => input.replaceAll("\\", "/"))
    .filter((input) => input.includes("node_modules/@arc/framework/"));
  assert.ok(runtimeInputs.some((input) => input.endsWith("/dist/web/jsx-runtime.js")));
  assert.ok(runtimeInputs.every((input) => input.includes("/dist/")), runtimeInputs.join("\n"));
  console.log("Packed CLI builds Fullstack Tasks with one compiled browser runtime: passed");
} finally {
  await rm(temp, { recursive: true, force: true });
}

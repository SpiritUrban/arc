import { replayWorkspace } from "./replay.mjs";
import { rm, mkdtemp, copyFile, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import {
  schedules,
  verify,
  overlap,
  concurrentRefresh,
  interveningItem,
} from "./explore.mjs";
import { workspace, card } from "./card.mjs";
import { session } from "./session.mjs";
const base = new URL("./", import.meta.url);
const app = await workspace();
const ir = app.graph(),
  model = card(ir);
await app.close();
const all = schedules(),
  compact = schedules(5, true),
  enriched = schedules(5, "failures");
console.log(
  "IR / card bytes",
  Buffer.byteLength(JSON.stringify(ir)),
  Buffer.byteLength(JSON.stringify(model)),
);
console.log("paths", all.length, compact.length, enriched.length);
assert.equal(await verify(session, all), null);
assert.equal(await overlap(session), null);
assert.equal(await concurrentRefresh(session), null);
assert.equal(await interveningItem(session), null);
// Restore the pre-fix session for the first historical repair trial.
function withoutReadBuffer(source) {
  return source
    .replace(
      /\/\/ A read may[\s\S]*?current.deferred = cart;/,
      "confirm(current, cart);",
    )
    .replace(/if \(current.deferred\) \{[^}]+\}/, "");
}
const mutations = [
  [
    "ledger.mjs",
    "cart.revision > account.confirmed.revision",
    "cart.revision !== account.confirmed.revision",
  ],
  [
    "session.mjs",
    "current.pending.shift();",
    "if (!current.error) current.pending.shift(); else current.pending.splice(0);",
  ],
  [
    "session.mjs",
    "current.pending.shift();",
    "if(current.error) current.confirmed = input; current.pending.shift();",
  ],
  ["session.mjs"],
  [
    "session.mjs",
    "confirm(current, saved);",
    "if ((current.failures ?? 0) < 2) confirm(current, saved); current.failures=0;",
  ],
];
// The second mutation needs a queued overlapping edit, outside this grammar.
for (const [i, [file, from, to]] of mutations.entries()) {
  const dir = await mkdtemp(join(tmpdir(), "cart-fixture-"));
  try {
    for (const name of ["session.mjs", "catalog.mjs", "ledger.mjs"])
      await copyFile(new URL(name, base), join(dir, name));
    const original = await readFile(join(dir, file), "utf8");
    let modified =
      i === 3 ? withoutReadBuffer(original) : original.replace(from, to);
    if (i === 4)
      modified = modified.replace(
        "current.error = error.message;\n        if (error.message",
        "current.failures=(current.failures??0)+1; current.error=error.message; if (error.message",
      );

    assert.notEqual(modified, original);
    await writeFile(join(dir, file), modified);
    const mutant = await import(pathToFileURL(join(dir, "session.mjs")));
    const full = await verify(mutant.session, all),
      reduced = await verify(mutant.session, compact);
    if (i === 4) assert.equal(reduced, null);
    else assert.deepEqual(reduced, full);
    assert.deepEqual(await verify(mutant.session, enriched), full);
    assert.equal(!!full, i === 0 || i === 2 || i === 4);
    console.log(i, full?.path ?? "escaped");
    const observed = full ?? (await overlap(mutant.session));
    assert.ok(observed);
    if (!full) console.log("overlap", observed);
    if (i === 0) {
      const real = await replayWorkspace(mutant.session, observed);
      assert.equal(real.actual, observed.actual);
      const clean = await replayWorkspace(session, observed);
      assert.equal(clean.actual, observed.expected);
      console.log("counterexample", JSON.stringify(real));
    }
    if (!(
      (i === 0 && process.argv.includes("--prepare")) ||
      (i === 3 && process.argv.includes("--prepare-overlap"))
    ))
      continue;
    for (const arm of ["standard", "witness", "model"]) {
      const root = await mkdtemp(join(tmpdir(), "cart-repair-"));
      for (const name of ["session.mjs", "catalog.mjs", "ledger.mjs"])
        await copyFile(join(dir, name), join(root, name));
      if (i === 0) {
        const path = join(root, "session.mjs");
        await writeFile(path, withoutReadBuffer(await readFile(path, "utf8")));
      }
      const evidence = arm === "standard" ? {} : { witness: observed };
      if (arm === "model") evidence.card = model;
      await writeFile(
        join(root, "case.json"),
        JSON.stringify(
          { failure: "Cart quantity wrong after synchronization", ...evidence },
          null,
          2,
        ),
      );
      await copyFile(new URL("explore.mjs", base), join(root, "grader.mjs"));
      await writeFile(
        join(root, "check.mjs"),
        `
import {appendFileSync} from "node:fs";
import {session} from "./session.mjs";
import {verify,schedules,overlap,concurrentRefresh} from "./grader.mjs";
const error=await verify(session,schedules(5,true))${i === 0 ? "" : "??await overlap(session)??await concurrentRefresh(session)"};
appendFileSync("attempts.jsonl",JSON.stringify({time:Date.now(),passed:!error})+"\\n");
console.log(error?"Cart quantity wrong after synchronization":"pass");
if(error)process.exitCode=1;`,
      );
      console.log(arm, root);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

import assert from "node:assert/strict";
import { build } from "esbuild";
import { parseHTML } from "linkedom";
import { fileURLToPath } from "node:url";
import { appendFileSync } from "node:fs";
const [stack, level = "5"] = process.argv.slice(2);
assert.match(stack, /^(arc|vanilla|react|journal|commands)$/);
const base = fileURLToPath(new URL("./", import.meta.url));
const { window } = parseHTML("<html><body><main></main></body></html>");
Object.assign(globalThis, {
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  Node: window.Node,
});
const target = document.querySelector("main");
const products = Object.freeze(
  [
    ["a", "A & B", 3],
    ["b", "<i>", 0],
    ["c", "C", 2],
  ].map(([id, label, stock]) => Object.freeze({ id, label, stock })),
);
const wait = () => new Promise((resolve) => setTimeout(resolve, 15));
const start = Date.now();
let passed = false;
try {
  const {
    outputFiles: [bundle],
  } = await build({
    entryPoints: [base + stack + "/app.jsx"],
    bundle: true,
    write: false,
    format: "cjs",
    platform: "browser",
    jsx: "automatic",
    jsxImportSource: stack === "arc" ? "@arc/framework/web" : "react",
    conditions: ["arc-source"],
    nodePaths: [base + "../../examples/react-workspace/node_modules"],
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const mod = { exports: {} };
  new Function("module", bundle.text)(mod);
  const cleanup = mod.exports.mount(target, products);
  await wait();
  const rows = () => [...target.querySelectorAll("[data-row]")];
  const row = (i) => rows()[i];
  const get = (key, i) =>
    (i === undefined ? target : row(i)).querySelector("[data-" + key + "]");
  const click = async (key, i) => {
    get(key, i).dispatchEvent(new window.Event("click", { bubbles: true }));
    await wait();
  };
  const qty = (i, n) => assert.equal(get("qty", i).textContent, String(n));
  const disabled = (key, i, value) =>
    assert.equal(get(key, i).hasAttribute("disabled"), value);
  assert.deepEqual(
    rows().map((r) => r.dataset.row),
    ["a", "b", "c"],
  );
  products.forEach(({ label }, i) => {
    assert.equal(get("label", i).textContent, label);
    qty(i, 0);
  });
  await click("add", 0);
  qty(0, 1);
  qty(2, 0);
  if (level >= 2) {
    disabled("add", 1, true);
    disabled("add", 0, false);
    await click("add", 0);
    await click("add", 0);
    disabled("add", 0, true);
    qty(0, 3);
  }
  if (level >= 3) {
    disabled("remove", 2, true);
    await click("remove", 0);
    qty(0, 2);
    disabled("add", 0, false);
    const { decrement } = await import("./" + stack + "/policy.js");
    assert.equal(decrement(0), 0);
    assert.equal(decrement(4), 3);
  }
  if (level >= 4) {
    const { change } = await import("./" + stack + "/policy.js");
    for (let q = 0; q <= 5; q++)
      for (let d = -8; d <= 8; d++)
        assert.equal(change(q, d, 5), Math.min(5, Math.max(0, q + d)));
  }
  if (level >= 5) {
    await click("add", 2);
    assert.equal(get("total").textContent, "3");
    assert.equal(get("total").closest("[data-row]"), null);
    disabled("reset", undefined, false);
    await click("reset");
    products.forEach((_, i) => {
      qty(i, 0);
      disabled("remove", i, true);
      disabled("add", i, i === 1);
    });
    disabled("reset", undefined, true);
    assert.equal(get("total").textContent, "0");
  }
  cleanup();
  await wait();
  assert.equal(target.childNodes.length, 0);
  passed = true;
  console.log("pass", stack, level, bundle.contents.length);
} finally {
  if (process.env.TRIAL_LOG)
    appendFileSync(
      process.env.TRIAL_LOG,
      JSON.stringify({ stack, level, start, passed }) + "\n",
    );
}

import { build } from "esbuild";
import { chromium } from "../../tests/workspace-parity/node_modules/playwright/index.mjs";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const base = fileURLToPath(new URL("./", import.meta.url));
const stacks = ["arc", "react", "vanilla", "commands", "journal"];
async function bundle(stack, mutant = false) {
  const {
    outputFiles: [file],
  } = await build({
    entryPoints: [base + stack + "/app.jsx"],
    bundle: true,
    minify: true,
    write: false,
    format: "iife",
    globalName: "trial",
    jsx: "automatic",
    tsconfigRaw: {
      compilerOptions: {
        jsxImportSource: stack === "arc" ? "@arc/framework/web" : "react",
      },
    },
    conditions: ["arc-source"],
    nodePaths: [base + "../../examples/react-workspace/node_modules"],
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: mutant
      ? [
          {
            name: "boundary-defect",
            setup(builder) {
              builder.onLoad({ filter: /policy\.js$/ }, async ({ path }) => ({
                contents: (await readFile(path, "utf8")).replace(
                  "stock) {",
                  "stock) { if(quantity===1 && stock===2 && delta===-1) return 1;",
                ),
              }));
            },
          },
        ]
      : [],
  });
  return file;
}

// Run in Chromium. Observe committed DOM for both synchronous and deferred renders.
function install() {
  document.body.innerHTML = "<main></main>";
  const target = document.querySelector("main");
  window.commit = (fn) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("No DOM commit")), 2000);
      const observer = new MutationObserver(() => {
        const ms = performance.now() - start;
        observer.disconnect();
        clearTimeout(timer);
        resolve(ms);
      });
      observer.observe(target, {
        childList: true,
        characterData: true,
        subtree: true,
        attributes: true,
      });
      const start = performance.now();
      fn();
    });
  window.render = async (stocks) => {
    const products = stocks.map((stock, index) => ({
      id: String(index),
      label: "Item " + index,
      stock,
    }));
    return commit(() => {
      window.cleanup = trial.mount(target, products);
    });
  };
  window.dispose = () => {
    cleanup();
    window.cleanup = null;
    if (target.childNodes.length) throw Error("Cleanup failed");
  };
  window.act = async function (key) {
    const button = target.querySelector(
      key === "reset"
        ? "[data-reset]"
        : '[data-row="' +
            key.slice(1) +
            '"] [data-' +
            (key[0] === "+" ? "add" : "remove") +
            "]",
    );
    if (button.disabled) throw Error("Disabled " + key);
    return commit(() => button.click());
  };
}

async function performanceTrial(page, count) {
  const session = await page.context().newCDPSession(page);
  const heap = async () => {
    await session.send("HeapProfiler.collectGarbage");
    return (await session.send("Runtime.getHeapUsage")).usedSize;
  };
  const before = await heap();
  const mount = await page.evaluate((n) => render(Array(n).fill(2)), count);
  const retained = (await heap()) - before;
  const result = await page.evaluate(async () => {
    let elapsed = 0;
    for (let i = 0; i < 100; i++) {
      elapsed += await act(i % 2 ? "-0" : "+0");
      if (
        document.querySelector("[data-total]").textContent !==
        String(1 - (i % 2))
      )
        throw Error("Wrong total");
    }
    await act("+0");
    await act("+1");
    const reset = await act("reset");
    if (document.querySelector("[data-total]").textContent !== "0")
      throw Error("Wrong reset");
    dispose();
    return { update: elapsed / 100, reset };
  });
  await session.detach();
  return { mount, retained, ...result };
}

// Enumerate a shortest prefix to each observable state, then every enabled edge.
// Independently track expected quantities and control availability.
async function explore() {
  const stocks = [3, 0, 2];
  const queue = [{ state: [0, 0, 0], path: [] }],
    seen = new Set(["0,0,0"]);
  let transitions = 0;
  for (const { state, path } of queue) {
    const actions = [];
    for (const [i, n] of state.entries()) {
      if (n < stocks[i]) actions.push("+" + i);
      if (n > 0) actions.push("-" + i);
    }
    if (state.some(Boolean)) actions.push("reset");
    for (const action of actions) {
      const next = state.map((n, i) =>
        action === "reset"
          ? 0
          : n + (action === "+" + i ? 1 : action === "-" + i ? -1 : 0),
      );
      const trace = [...path, action];
      await render(stocks);
      for (const a of trace) {
        // A defective no-op may never trigger a mutation.
        const button = document.querySelector(
          a === "reset"
            ? "[data-reset]"
            : '[data-row="' +
                a.slice(1) +
                '"] [data-' +
                (a[0] === "+" ? "add" : "remove") +
                "]",
        );
        button.click();
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      const actual = [...document.querySelectorAll("[data-row]")].map((row) => [
        Number(row.querySelector("[data-qty]").textContent),
        row.querySelector("[data-add]").disabled,
        row.querySelector("[data-remove]").disabled,
      ]);
      const expected = next.map((n, i) => [n, n === stocks[i], n === 0]);
      const total = next.reduce((a, b) => a + b, 0);
      const valid =
        JSON.stringify(actual) === JSON.stringify(expected) &&
        Number(document.querySelector("[data-total]").textContent) === total &&
        document.querySelector("[data-reset]").disabled === (total === 0);
      dispose();
      transitions++;
      if (!valid) return { trace, actual, expected };
      if (!seen.has(String(next))) {
        seen.add(String(next));
        queue.push({ state: next, path: trace });
      }
    }
  }
  return { states: seen.size, transitions };
}

const browser = await chromium.launch();
try {
  const files = new Map();
  for (const stack of stacks) {
    const file = await bundle(stack);
    files.set(stack, file);
    for (const mutant of [false, true]) {
      const page = await browser.newPage();
      await page.addScriptTag({
        content: (mutant ? await bundle(stack, true) : file).text,
      });
      await page.evaluate(install);
      const report = await page.evaluate(explore);
      if (mutant) assert.deepEqual(report.trace, ["+2", "-2"]);
      else assert.deepEqual(report, { states: 12, transitions: 45 });
      console.log(stack, mutant ? "mutant" : "clean", JSON.stringify(report));
      await page.close();
    }
  }
  for (const count of [10, 200]) {
    const samples = [];
    for (let round = 0; round < 5; round++)
      for (const stack of stacks.slice(round).concat(stacks.slice(0, round))) {
        const page = await browser.newPage();
        await page.route("http://localhost/", (route) =>
          route.fulfill({
            contentType: "text/html",
            body: "<!doctype html><body></body>",
          }),
        );
        await page.goto("http://localhost/");
        await page.addScriptTag({ content: files.get(stack).text });
        await page.evaluate(install);
        await performanceTrial(page, count);
        samples.push({ stack, ...(await performanceTrial(page, count)) });
        await page.close();
      }
    for (const stack of stacks) {
      const rows = samples.filter((row) => row.stack === stack);
      const median = (k) => rows.map((r) => r[k]).sort((a, b) => a - b)[2];
      console.log(
        stack,
        count,
        files.get(stack).contents.length,
        JSON.stringify(
          Object.fromEntries(
            ["mount", "retained", "update", "reset"].map((k) => [k, median(k)]),
          ),
        ),
      );
    }
  }
} finally {
  await browser.close();
}

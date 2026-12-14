import assert from "node:assert/strict";
import { compile } from "./build.mjs";
import { host } from "./host.mjs";
import { attach } from "./driver.mjs";

async function sample(page, server, build) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const start = performance.now();
  const driver = await attach(page, server, build.code);
  await driver.open();
  const startup = performance.now() - start;
  const real = await page.evaluate(async () => {
    const target = document.querySelector("main");
    let mutations = 0;
    const observer = new MutationObserver((list) => (mutations += list.length));
    observer.observe(target, {
      subtree: true,
      attributes: true,
      characterData: true,
      childList: true,
    });
    let optimistic = 0,
      commit = 0;
    for (let i = 0; i < 12; i++) {
      const finished = new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(Error("Missing confirmation")),
          3000,
        );
        const done = new MutationObserver(() => {
          if (!target.querySelector("[data-pending]").textContent) {
            done.disconnect();
            clearTimeout(timer);
            resolve();
          }
        });
        done.observe(target, {
          subtree: true,
          childList: true,
          characterData: true,
        });
      });
      const started = performance.now();
      driver.click(i % 2 ? "remove" : "add", 0);
      await Promise.resolve();
      if (driver.read().total !== 1 - (i % 2))
        throw Error("optimistic DOM missing");
      optimistic += performance.now() - started;
      await finished;
      if (driver.read().pending || driver.read().error)
        throw Error("save failed");
      commit += performance.now() - started;
    }
    observer.disconnect();
    driver.leave();
    return {
      optimistic: optimistic / 12,
      commit: commit / 12,
      mutations: mutations / 12,
    };
  });
  // Amortize GC noise across simultaneous isolated instances. Use captured
  // Workspace data, excluding the Playwright transport and server service time.
  const cart = await driver.saved(0);
  const stock = (await server.rpc("stock.list", 0, {})).value;
  await page.evaluate(
    ({ cart, stock }) => {
      const read = async (id) => (id === "cart.get" ? cart : stock);
      window.batch = async (n) => {
        window.instances = [];
        const start = performance.now();
        for (let i = 0; i < n; i++) {
          const target = document.createElement("div");
          document.body.append(target);
          const instance = cartLab.open(target, 0, read);
          await instance.ready;
          instances.push(() => {
            instance.dispose();
            target.remove();
          });
        }
        return (performance.now() - start) / n;
      };
      window.clearBatch = () => {
        for (const dispose of instances) dispose();
        instances = [];
      };
    },
    { cart, stock },
  );
  const cdp = await page.context().newCDPSession(page);
  const heap = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    return (await cdp.send("Runtime.getHeapUsage")).usedSize;
  };
  const count = 60;
  await page.evaluate(async (n) => {
    await batch(n);
    clearBatch();
  }, count);
  const before = await heap();
  const mount = await page.evaluate((n) => batch(n), count);
  const mounted = await heap();
  await page.evaluate(() => clearBatch());
  const after = await heap();
  await cdp.send("HeapProfiler.startSampling", {
    samplingInterval: 2048,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  });
  await page.evaluate(async (n) => {
    await batch(n);
    clearBatch();
  }, count);
  const { profile } = await cdp.send("HeapProfiler.stopSampling");
  const allocated = profile.samples.reduce((n, s) => n + s.size, 0) / count;
  await cdp.detach();
  assert.deepEqual(errors, []);
  return {
    build: build.ms,
    startup,
    mount,
    ...real,
    heap: (mounted - before) / count,
    residual: (after - before) / count,
    allocated,
  };
}

export async function measure(browser, stacks) {
  const server = await host();
  try {
    const rows = [];
    for (let round = -1; round < 12; round++) {
      const offset = Math.max(round, 0) % stacks.length;
      for (const stack of stacks
        .slice(offset)
        .concat(stacks.slice(0, offset))) {
        const build = await compile(stack);
        const page = await browser.newPage();
        try {
          const result = await sample(page, server, build);
          if (round >= 0) rows.push({ stack, round, ...result });
        } finally {
          await page.close();
        }
      }
    }
    console.log("samples", JSON.stringify(rows));
    for (const stack of stacks) {
      const values = rows.filter((r) => r.stack === stack);
      const stats = {};
      for (const key of Object.keys(values[0]).slice(2)) {
        const sorted = values.map((v) => v[key]).sort((a, b) => a - b);
        stats[key] = [3, 6, 9].map(
          (i) => +((sorted[i - 1] + sorted[i]) / 2).toFixed(4),
        );
      }
      console.log(stack, JSON.stringify(stats));
    }
  } finally {
    await server.close();
  }
}

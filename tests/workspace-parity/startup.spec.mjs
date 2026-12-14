import { test, expect } from "@playwright/test";
import { writeFileSync } from "node:fs";

function observe(probe) {
  const stats = (window.startupStats = {});
  window.timed = (key, fn) => {
    const item = (stats[key] ??= { count: 0, ms: 0 });
    item.count++;
    const start = performance.now();
    try {
      return fn();
    } finally {
      item.ms += performance.now() - start;
    }
  };
  if (probe) {
    for (const [proto, keys, group] of [
      [
        Document.prototype,
        [
          "createElement",
          "createTextNode",
          "createComment",
          "createDocumentFragment",
        ],
        "creation",
      ],
      [EventTarget.prototype, ["addEventListener"], "events"],
    ]) {
      for (const key of keys) {
        const original = proto[key];
        proto[key] = function (...args) {
          return window.timed(group, () => original.apply(this, args));
        };
      }
    }
  }
  const observer = new MutationObserver(() => {
    if (
      document.querySelector(".order-empty strong")?.textContent.trim() !==
      "Тут з’являться замовлення"
    )
      return;
    if (
      ![...document.querySelectorAll("button.user-row")].some((row) =>
        row.textContent.includes("Demo User"),
      )
    )
      return;
    observer.disconnect();
    performance.mark("lab-dom");
    requestAnimationFrame(() =>
      requestAnimationFrame(() => performance.mark("lab-frame")),
    );
  });
  observer.observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
  });
}

function instrument(code) {
  return code
    .replace(
      "function mount(def, target, options = {}) {",
      'function mount(def,target,options={}) {return window.timed("view:"+def.id,()=>measuredMount(def,target,options))} function measuredMount(def, target, options = {}) {',
    )
    .replaceAll(
      "dep._children.add(node);",
      'window.timed("links",()=>dep._children.add(node));',
    )
    .replaceAll(
      "node._listeners.add(fn);",
      'window.timed("listeners",()=>node._listeners.add(fn));',
    )
    .replace(
      /const next = (def\.compute\(.*\));/g,
      'const next = window.timed(ready?"recompute":"compute",()=>$1);',
    )
    .replace("app.start();", 'window.timed("activate",()=>app.start());')
    .replace(
      "app.mount(root, target);",
      'window.timed("mount",()=>app.mount(root,target));',
    )
    .replaceAll(
      "compileArchitecture([def]);",
      'window.timed("validate",()=>compileArchitecture([def]));',
    );
}

function summarize(events) {
  const end = events.find((e) => e.name === "lab-frame");
  const main = events.filter(
    (e) => e.pid === end.pid && e.tid === end.tid && e.ts <= end.ts && e.dur,
  );
  const start = main.find((e) => e.name === "ParseHTML")?.ts ?? 0;
  const union = (pattern) => {
    let last = start,
      sum = 0;
    for (const e of main
      .filter((e) => pattern.test(e.name))
      .sort((a, b) => a.ts - b.ts)) {
      const until = Math.min(end.ts, e.ts + e.dur);
      sum += Math.max(0, until - Math.max(last, e.ts));
      last = Math.max(last, until);
    }
    return sum / 1000;
  };
  return {
    backgroundParse:
      events
        .filter(
          (e) =>
            e.pid === end.pid &&
            e.ts >= start &&
            e.ts < end.ts &&
            e.name === "v8.parseOnBackgroundParsing",
        )
        .reduce((sum, e) => sum + (e.dur ?? 0), 0) / 1000,
    moduleEvaluation: union(/^v8\.evaluateModule$/),
    compile: union(/^(v8\.compile|V8\.Compile|v8\.parse)/i),
    execution: union(
      /^(EvaluateScript|EvaluateModule|v8\.evaluateModule|FunctionCall|RunMicrotasks)$/,
    ),
    layout: union(/^(Layout|UpdateLayoutTree)$/),
    paint: union(/^(Paint|PrePaint|Layerize)$/),
  };
}

test("paired order startup", async ({ browser }, info) => {
  test.setTimeout(180000);
  const reports = [];
  for (const mode of ["plain", "trace", "probe", "hint", "latency"]) {
    const hints = mode === "hint" || mode === "latency";
    const variants = hints ? ["control", "entry", "preload"] : ["arc", "react"];
    const rounds = hints ? 12 : mode === "plain" ? 10 : 4;
    for (let round = -2; round < rounds; round++) {
      const offset = hints ? Math.floor(Math.max(0, round) / 2) % 3 : 0;
      const order = variants.slice(offset).concat(variants.slice(0, offset));
      for (const stack of round % 2 ? order.reverse() : order) {
        const context = await browser.newContext();
        try {
          const page = await context.newPage();
          const react = stack === "react";
          const url = "http://127.0.0.1:" + (react ? 4429 : 4428) + "/orders";
          await page.addInitScript(observe, mode === "probe");
          if (hints) {
            await page.route(url, async (route) => {
              const response = await route.fetch();
              const html = await response.text();
              const hint =
                /<link rel="modulepreload" href="\/chunks\/[\w-]+\.js">/g;
              const links = html.match(hint);
              expect(links.length).toBeGreaterThan(1);
              const body =
                stack === "preload"
                  ? html
                  : html.replace(hint, (link) =>
                      stack === "entry" && link === links[0] ? link : "",
                    );
              await route.fulfill({ response, body });
            });
          }
          if (mode === "probe") {
            await page.route("**/*.js", async (route) => {
              const response = await route.fetch();
              const code = await response.text();
              await route.fulfill({
                response,
                body: react ? code : instrument(code),
              });
            });
          }
          const client = await context.newCDPSession(page);
          if (mode === "latency") {
            await client.send("Network.enable");
            await client.send("Network.emulateNetworkConditions", {
              offline: false,
              latency: 30,
              downloadThroughput: -1,
              uploadThroughput: -1,
            });
          }
          const events = [];
          if (mode === "trace") {
            client.on("Tracing.dataCollected", ({ value }) =>
              events.push(...value),
            );
            await client.send("Tracing.start", {
              categories:
                "devtools.timeline,blink.user_timing,v8,v8.execute,loading,disabled-by-default-devtools.timeline",
              transferMode: "ReportEvents",
            });
          }
          await page.goto(url);
          await page.waitForFunction(
            () => performance.getEntriesByName("lab-frame").length > 0,
            null,
            { timeout: 8000 },
          );
          let trace = {};
          if (mode === "trace") {
            const done = new Promise((resolve) =>
              client.once("Tracing.tracingComplete", resolve),
            );
            await client.send("Tracing.end");
            await done;
            if (round === 0)
              writeFileSync(
                info.outputPath(stack + ".json"),
                JSON.stringify({ traceEvents: events }),
              );
            trace = summarize(events);
          }
          await expect(
            page.getByRole("button", { name: /Demo User/ }),
          ).toBeVisible();
          await expect(
            page.getByText("Тут з’являться замовлення"),
          ).toBeVisible();
          const data = await page.evaluate(() => {
            const resources = performance.getEntriesByType("resource");
            const js = resources.filter((e) => e.name.endsWith(".js"));
            const api = resources.filter((e) =>
              /\/(users|orders)(\.list)?$/.test(e.name),
            );
            return {
              dom: performance.getEntriesByName("lab-dom")[0].startTime,
              frame: performance.getEntriesByName("lab-frame")[0].startTime,
              fcp: performance.getEntriesByName("first-contentful-paint")[0]
                ?.startTime,
              jsEnd: Math.max(...js.map((e) => e.responseEnd)),
              bytes: js.reduce((n, e) => n + e.decodedBodySize, 0),
              apiStart: Math.min(...api.map((e) => e.startTime)),
              apiEnd: Math.max(...api.map((e) => e.responseEnd)),
              resources: resources.map((e) => [
                new URL(e.name).pathname,
                e.startTime,
                e.responseEnd,
              ]),
              ...window.startupStats,
            };
          });
          if (mode === "probe" && !react)
            for (const name of [
              "compute",
              "links",
              "mount",
              "activate",
              "validate",
              "listeners",
              "view:stock.availability",
              "view:orders.page",
              "view:users.page",
            ])
              expect(data[name]?.count).toBeGreaterThan(0);
          expect(Number.isFinite(data.apiStart)).toBe(true);
          if (round >= 0)
            reports.push({ mode, stack, round, ...data, ...trace });
        } finally {
          await context.close();
        }
      }
    }
  }
  writeFileSync(
    info.outputPath("samples.json"),
    JSON.stringify(reports, null, 2),
  );
  for (const mode of ["plain", "trace", "probe", "hint", "latency"])
    for (const stack of ["arc", "react", "control", "entry", "preload"]) {
      const rows = reports.filter((r) => r.mode === mode && r.stack === stack);
      if (!rows.length) continue;
      const median = (values) => {
        const sorted = values.sort((a, b) => a - b);
        const n = sorted.length;
        return +((sorted[n / 2 - 1] + sorted[n / 2]) / 2).toFixed(3);
      };
      const result = {};
      for (const key of Object.keys(rows[0])) {
        if (["mode", "stack", "round", "resources"].includes(key)) continue;
        result[key] =
          typeof rows[0][key] === "object"
            ? ["count", "ms"].map((k) => median(rows.map((r) => r[key][k])))
            : median(rows.map((r) => r[key]));
      }
      console.log(mode, stack, JSON.stringify(result));
    }
});

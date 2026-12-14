import { cp, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";
import { importApplication } from "../../framework/src/fullstack/reactive-jsx.ts";
import { buildWeb, staticWeb } from "../../framework/src/fullstack/build.ts";
import { internalTransport } from "../../framework/src/fullstack/server.ts";
import { serve, closeServer, handler } from "../../framework/src/http.ts";
import { expect } from "../../tests/workspace-parity/node_modules/@playwright/test/index.mjs";

const base = fileURLToPath(new URL("./", import.meta.url));
async function site(root, variant) {
  const dir = join(root, variant);
  await cp(new URL("../../examples/workspace", import.meta.url), dir, {
    recursive: true,
  });
  if (variant === "hybrid") {
    const file = join(dir, "cart/page.tsx");
    const source = await readFile(file, "utf8");
    const start = source.indexOf("<ul>"),
      end = source.indexOf("</ul>", start);
    if (start < 0 || end < 0) throw Error("Workspace cart list changed");
    const replacement = (
      source.slice(0, start) +
      "<CartRows />" +
      source.slice(end + 5)
    ).replace(
      "export const CartPage",
      "const CartRows = cartRows(view, rows, busy, changeQuantity, quantityLimits.max);\nexport const CartPage",
    );
    await cp(join(base, "workspace-rows.mjs"), join(dir, "cart/rows.mjs"));
    await writeFile(
      file,
      'import {cartRows} from "./rows.mjs";\n' + replacement,
    );
  }
  const entry = pathToFileURL(join(dir, "app.ts"));
  const { createApp } = await importApplication(entry);
  const app = createApp();
  await app.compile({ entry });
  await app.start();
  const started = performance.now();
  const built = await buildWeb(app, { outDir: join(dir, "built") });
  const ms = performance.now() - started;
  const remote = internalTransport(app),
    rest = handler(app);
  const server = await serve(
    async (request) => {
      if (new URL(request.url).pathname.startsWith("/_arc/"))
        return remote(request);
      return (
        (await staticWeb(built.outDir, request, built.pages)) ?? rest(request)
      );
    },
    { port: 0 },
  );
  return {
    variant,
    origin: "http://127.0.0.1:" + server.address().port,
    ms,
    async rebuild() {
      const start = performance.now();
      await buildWeb(app, { outDir: built.outDir });
      return Math.round(performance.now() - start);
    },
    bytes: built.manifest.browserBytes,
    async close() {
      await closeServer(server);
      await app.close();
    },
  };
}

async function exercise(browser, site, round) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        if (
          document.querySelector("li p")?.textContent.includes("У кошику") &&
          document.querySelector("li button:not(:disabled)")
        ) {
          performance.mark("cart-ready");
          observer.disconnect();
        }
      });
      observer.observe(document, {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true,
      });
    });
    await page.goto(site.origin + "/cart");
    const panel = page.getByRole("region", { name: "Оформлення кошика" });
    const notebook = panel
      .getByRole("listitem")
      .filter({ hasText: "Блокнот А5" });
    await expect(notebook).toContainText("У кошику 0");
    await expect(notebook.getByText("Додати")).toBeEnabled();
    const data = await page.evaluate(() => ({
      ready: performance.getEntriesByName("cart-ready")[0].startTime,
      js: performance
        .getEntriesByType("resource")
        .filter((r) => r.name.endsWith(".js"))
        .reduce((n, r) => n + r.decodedBodySize, 0),
    }));
    await notebook.getByText("Додати").click();
    await expect(notebook).toContainText("У кошику 1");
    await notebook.getByText("Зменшити").click();
    await expect(notebook).toContainText("У кошику 0");
    await page.locator("nav a[href='/orders']").click();
    await expect(panel).toHaveCount(0);
    await page.locator("nav a[href='/cart']").click();
    await expect(notebook).toContainText("У кошику 0");
    if (round === 5) {
      await notebook.getByText("Додати").click();
      await expect(notebook).toContainText("У кошику 1");
      await panel.getByText("Оформити замовлення").click();
      await expect(notebook).toContainText("Доступно 7 · У кошику 0");
      await panel.getByRole("link").click();
      await expect(
        page.getByRole("region", { name: "Замовлення", exact: true }),
      ).toContainText("Блокнот А5 · 1");
    }
    expect(errors).toEqual([]);
    return data;
  } finally {
    await page.close();
  }
}

export async function fullWorkspace(browser) {
  const root = await mkdtemp(join(base, ".workspace-"));
  const sites = [];
  try {
    for (const variant of ["baseline", "hybrid"])
      sites.push(await site(root, variant));
    for (const s of sites) console.log(s.variant, s.ms, s.bytes);
    for (let i = 0; i < 4; i++)
      for (const s of i % 2 ? [...sites].reverse() : sites)
        console.log("rebuild", s.variant, await s.rebuild());
    for (let round = -1; round < 6; round++)
      for (const s of round % 2 ? [...sites].reverse() : sites) {
        const data = await exercise(browser, s, round);
        if (round >= 0) console.log(s.variant, round, data);
      }
  } finally {
    for (const s of sites) await s.close();
    await rm(root, { recursive: true, force: true });
  }
}

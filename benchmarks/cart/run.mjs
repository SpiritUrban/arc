import { fullWorkspace } from "./workspace.mjs";
import { measure } from "./measure.mjs";
import { chromium } from "../../tests/workspace-parity/node_modules/playwright/index.mjs";
import { compile } from "./build.mjs";
import { accept } from "./accept.mjs";
import { attach } from "./driver.mjs";
import { host } from "./host.mjs";
const stacks = ["arc", "manual", "projected", "generated"];
const browser = await chromium.launch();
let projected;
try {
  for (const stack of stacks) {
    const server = await host();
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e));
    try {
      const { code, ...build } = await compile(stack);
      if (stack === "projected") projected = code;
      if (stack === "generated")
        console.log(
          "Same bytes as manual with projected limits:",
          code === projected,
        );
      const driver = await attach(page, server, code);
      await accept(driver);
      if (errors.length) throw errors[0];
      console.log("PASS", stack, build, server.log.length, "server traces");
      if (stack === "arc")
        console.log(server.log.find((e) => e.operation === "cart.save"));
    } finally {
      await page.close();
      await server.close();
    }
  }
  if (process.argv.includes("--measure")) await measure(browser, stacks);
  if (process.argv.includes("--workspace")) await fullWorkspace(browser);
} finally {
  await browser.close();
}

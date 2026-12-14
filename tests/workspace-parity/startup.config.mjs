import config from "./playwright.config.mjs";
export default {
  ...config,
  projects: [{ name: "paired" }],
  testMatch: "startup.spec.mjs",
  workers: 1,
  use: { browserName: "chromium", trace: "off" },
};

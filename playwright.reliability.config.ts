import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";
import { uiUxChromiumProjectUse } from "./scripts/lib/uiUxBattleTestBrowser.mjs";

if (process.env.PW_DISPOSABLE_PLAN_AUTH !== "1") {
  throw new Error("Run the reliability smoke through the disposable Supabase runner.");
}

export default defineConfig({
  ...base,
  testDir: "./e2e/reliability",
  timeout: 180_000,
  expect: { timeout: 15_000 },
  retries: 0,
  workers: 1,
  outputDir: process.env.PW_RELIABILITY_EVIDENCE ?? "test-results/reliability",
  use: { ...base.use, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [{
    name: "mobile-smoke",
    use: {
      ...devices["iPhone 13"],
      browserName: "chromium",
      serviceWorkers: "block",
      ...uiUxChromiumProjectUse(process.env.UI_UX_BROWSER_CHANNEL),
    },
  }],
});

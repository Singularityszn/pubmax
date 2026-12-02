import { expect, test } from "@playwright/test";
import path from "node:path";

import { runnerShotDir } from "./helpers/runnerShotDir";

test.use({ viewport: { width: 390, height: 844 } });

const SHOTS = runnerShotDir("pubmax-wanted-wave-a");

test.describe("Wanted Wave A phone chrome", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        localStorage.setItem("pubmax-tour-v1-done", "1");
        localStorage.setItem("pubmax:first-run-welcome:v1", "1");
      } catch {
        // Storage may be blocked.
      }
    });
  });

  test("signed-out You page offers sign-in and shows no empty list at 390x844", async ({ page }) => {
    await page.goto("/u/you", { waitUntil: "domcontentloaded" });
    const invite = page.locator(".youIdentityIntro");
    await expect(invite.getByRole("heading", { name: "Your profile" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(invite.getByRole("link", { name: "Claim your @handle" })).toHaveAttribute("href", "/login?mode=signin&from=%2Fu%2Fyou");
    await expect(page.getByRole("heading", { name: "Pubs to try" })).toHaveCount(0, {
      timeout: 20_000,
    });
    await expect(page.getByText(/Sign in to keep a list of pubs to try/i)).toHaveCount(0);
    await page.screenshot({
      path: path.join(SHOTS, "wanted-wave-a-you-390.png"),
      fullPage: true,
    });
  });

  test("plan describe-first stays usable with Wanted chip lane absent when signed out", async ({
    page,
  }) => {
    const wantedReads: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.method() === "GET" && url.pathname === "/api/wanted") {
        wantedReads.push(url.search);
      }
    });
    await page.goto("/plan", { waitUntil: "domcontentloaded" });
    // Since #1402 the Screen primitive owns the planner's one heading
    // (components/plan/PlanDescribeFirst.tsx).
    await expect(
      page.getByRole("heading", { name: /Plan a pub crawl/ }),
    ).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByLabel("Your pubs to try")).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(wantedReads).toEqual([]);
    await page.screenshot({
      path: path.join(SHOTS, "wanted-wave-a-plan-390.png"),
      fullPage: true,
    });
  });
});

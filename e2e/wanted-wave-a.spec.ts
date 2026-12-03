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

  // Signed out, the You page is one invitation and a short list. The pubs-to-try
  // panel paints while identity is answering, then steps aside for a reader
  // who has no list yet (UX audit P2-B, 16 Oct 2026).
  test("signed-out You page names the list once and shows no empty panel at 390x844", async ({ page }) => {
    await page.goto("/u/you", { waitUntil: "domcontentloaded" });
    const invite = page.locator(".youIdentityIntro");
    await expect(invite.getByRole("heading", { name: "Claim your @handle." })).toBeVisible({
      timeout: 20_000,
    });
    await expect(invite).toContainText("keep a list of ones to try");
    await expect(page.getByRole("heading", { name: "Pubs to try" })).toHaveCount(0, {
      timeout: 20_000,
    });
    await expect(page.getByText(/Sign in to keep a list of pubs to try/i)).toHaveCount(0);
    await page.screenshot({
      path: path.join(SHOTS, "wanted-wave-a-you-390.png"),
      fullPage: true,
    });
  });

  test("signed-out Plan asks for a sign-in and reads no Wanted list", async ({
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
    // The planner opens for an account with a handle.
    await expect(
      page.getByRole("heading", { name: "Sign in to plan a crawl" }),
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

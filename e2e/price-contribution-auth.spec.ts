import { expect, test } from "@playwright/test";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";

test("a signed-out price link lets a guest log the price before any sign-in", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  await installDeterministicMapBasemap(page);
  await page.goto("/map?sel=venue-16pnwmm&contribute=price");
  const composer = page.locator(".dropComposer");
  await expect(composer.getByLabel("What did it cost?")).toBeVisible();
  await expect(page.getByRole("heading", { name: "What did you pay?" })).toHaveCount(0);
  await expect(composer.getByRole("button", { name: "Log it" })).toBeVisible();
  await expect(composer.getByRole("link", { name: /Sign in/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Add to plan/ })).toHaveCount(0);
});

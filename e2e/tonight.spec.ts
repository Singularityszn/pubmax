import { expect, test } from "@playwright/test";
import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
import { installVibesFixtures } from "./helpers/vibesFixtures";

test.beforeEach(async ({ page }) => {
  await installAuthDoubles(page);
  await installVibesFixtures(page);
});

test("a signed-out reader can browse Vibes and start a plan", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tonight");
  await expect(page.getByRole("heading", { name: "What’s on" })).toBeVisible();
  const start = page.getByRole("link", { name: "Plan a night", exact: true });
  await expect(start).toHaveAttribute("href", "/plan");
  await expect(page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Vibes", exact: true })).toHaveAttribute("href", "/tonight");
  await expect(page.getByRole("region", { name: "Your nights", exact: true }).getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
  await start.click();
  await expect(page.getByRole("heading", { level: 1, name: "Plan a night" })).toBeVisible();
});

test("an invited person's failed reply stays on the night with a retryable message", async ({ page }) => {
  await seedSignedIn(page, "A");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/invite/sample-borough-invite/rsvp", (route) => route.fulfill({ status: 503, json: { error: "Replies aren't working right now. Try again.", code: "UNAVAILABLE", retryable: true } }));
  await page.goto("/tonight");
  await expect(page.getByRole("heading", { name: "Picked for you" })).toBeVisible();
  const card = page.locator(".vibesNightCard").filter({ hasText: "Borough Market Sunday" });
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: "Can't go" })).toBeVisible();
  await card.getByRole("button", { name: "Going" }).click();
  await expect(card.getByRole("status")).toHaveText("Replies aren't working right now. Try again.");
  await expect(card.getByRole("button", { name: "Going" })).toBeEnabled();
});

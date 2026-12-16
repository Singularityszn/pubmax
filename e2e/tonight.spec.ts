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
  const start = page.getByRole("link", { name: "Plan a pub crawl", exact: true });
  await expect(start).toHaveAttribute("href", "/plan");
  await expect(page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Vibes", exact: true })).toHaveAttribute("href", "/tonight");
  await expect(page.getByRole("region", { name: "Your nights", exact: true }).getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
  await start.click();
  await expect(page.getByRole("heading", { level: 1, name: "Plan a pub crawl" })).toBeVisible();
});

test("a listing keeps its occurrence while category filters change", async ({ page }) => {
  await page.goto("/tonight");
  await expect(page.getByRole("link").filter({ hasText: "Live folk in the back bar" })).toHaveAttribute("href", "/tonight/listing/vibes-folk?at=2026-12-10T20%3A30%3A00Z");
  await page.getByRole("button", { name: "Pub quiz", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Thursday pub quiz", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Live folk in the back bar", exact: true })).toHaveCount(0);
});

test("an invited person's failed reply stays on the night with a retryable message", async ({ page }) => {
  await seedSignedIn(page, "A");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/invite/sample-borough-invite/rsvp", (route) => route.fulfill({ status: 503, json: { error: "RSVPs are unavailable.", code: "UNAVAILABLE", retryable: true } }));
  await page.goto("/tonight");
  const card = page.locator(".vibesNightCard").filter({ hasText: "Borough Market Sunday" });
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: "Can't go" })).toBeVisible();
  await card.getByRole("button", { name: "Count me in" }).click();
  await expect(card.getByRole("status")).toHaveText("RSVPs are unavailable.");
  await expect(card.getByRole("button", { name: "Count me in" })).toBeEnabled();
});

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
  await expect(page.locator(".vibesSignIn").getByRole("link", { name: "Sign in" })).toBeVisible();
  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("link", { name: "Your nights" })).toHaveCount(0);
  await start.click();
  await expect(page.getByRole("heading", { level: 1, name: "Plan a night" })).toBeVisible();
});

test("a person with no upcoming nights can reach Past without losing the chosen place", async ({ page }) => {
  await seedSignedIn(page, "A");
  const place = "/tonight?place=Sheffield&lat=53.3801&lng=-1.4789";
  await page.route("**/api/vibes/nights?**", (route) => route.fulfill({ json: { nights: [] } }));
  const read = page.waitForResponse((response) => response.url().includes("/api/vibes/nights?period=upcoming"));
  await page.goto(place);
  await read;
  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("region", { name: "Your nights" })).toHaveCount(0);
  const history = page.locator("#vibes-more").getByRole("link").first();
  await expect(history).toHaveAccessibleName("Your nights");
  await expect(history).toHaveAttribute("href", `${place}&nights=all`);
  await history.click();
  const past = page.getByRole("tab", { name: "Past" });
  await past.click();
  await expect(page).toHaveURL(`${place}&nights=all&period=past`);
  await expect(past).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#vibes-more a[href*='nights=all']")).toHaveCount(0);
});

test("an invited person's failed reply stays on the night with a retryable message", async ({ page }) => {
  await seedSignedIn(page, "A");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/invite/sample-borough-invite/rsvp", (route) => route.fulfill({ status: 503, json: { error: "Replies aren't working right now. Try again.", code: "UNAVAILABLE", retryable: true } }));
  await page.goto("/tonight");
  await expect(page.getByRole("heading", { name: "Picked for you" })).toBeVisible();
  await expect(page.locator(".vibesNightCard")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Thursday Soho Pint Crawl" })).toBeVisible();
  await page.getByRole("link", { name: "See all nights (3) · 1 invite", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Upcoming" })).toBeVisible();
  const card = page.locator(".vibesNightCard").filter({ hasText: "Borough Market Sunday" });
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: "Can't go" })).toBeVisible();
  await card.getByRole("button", { name: "Going" }).click();
  await expect(card.getByRole("status")).toHaveText("Replies aren't working right now. Try again.");
  await expect(card.getByRole("button", { name: "Going" })).toBeEnabled();
});

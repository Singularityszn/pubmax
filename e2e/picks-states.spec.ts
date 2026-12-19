import { test, expect } from "@playwright/test";
import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";

test.describe("Today carries no picks", () => {
  // Vibes needs a claimed account.
  test.beforeEach(async ({ page }) => {
    await installAuthDoubles(page);
    await seedSignedIn(page, "A");
  });

  // The day page names no picks state and hands the night to Vibes.
  test("the day page has no picks section and one way to tonight", async ({ page }) => {
    await page.goto("/today");
    await expect(page.getByTestId("today-screen")).toBeVisible();
    await expect(page.getByTestId("today-picks")).toHaveCount(0);
    await expect(page.locator("[data-picks-state]")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Tonight on Vibes" })).toHaveAttribute("href", "/tonight");
  });
});

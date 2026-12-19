import { expect, test } from "@playwright/test";
import { openHeaderMore } from "./helpers/headerThemeControl";

// Spoons lives in the header's More menu. It opens the searchable ranking of
// recorded costs.
for (const width of [1440]) {
  test(`${width}px Spoons from More opens searchable recorded costs`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/privacy");

    await expect(async () => {
      const menu = await openHeaderMore(page);
      await menu.getByRole("menuitem", { name: /^Spoons/ }).click();
      await expect(page.getByRole("searchbox", { name: "Find a Spoons" })).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/spoons-value$/);
    const menu = await openHeaderMore(page);
    await expect(menu.getByRole("menuitem", { name: /^Spoons/ })).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("Escape");

    const search = page.getByRole("searchbox", { name: "Find a Spoons" });
    await search.fill("Teignmouth");
    const rows = page.locator(".spoonsTable tbody tr");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("The Jolie Brise");
    await expect(rows.first()).toContainText("£9.96");
    await rows.first().locator("summary").click();
    await expect(rows.first()).toContainText("£8.97 total");
    await expect(rows.first()).toContainText("£0.99 total");
    await expect(rows.first()).not.toContainText("Source read 2026-08-30");
    await page.screenshot({ path: testInfo.outputPath(`spoons-costs-${width}.png`) });

    await search.fill("no-such-pub-for-this-search");
    await expect(page.getByText("No pubs match this search.")).toBeVisible();
    // The table lists the first 24 matches and says how many there are.
    await page.getByRole("link", { name: "Show all pubs" }).click();
    await expect(page).toHaveURL(/\/spoons-value$/);
    await expect(search).toHaveValue("");
    await expect(page.locator(".spoonsTableCaption")).toHaveText(/^Showing 24 of 805 matching pubs\./);
    await expect(rows).toHaveCount(24);
    expect(errors).toEqual([]);
  });
}

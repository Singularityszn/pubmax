import { expect, test } from "@playwright/test";

// Captain, 1 Nov 2026: Spoons is a desktop door only. The desktop door opens
// the searchable ranking of recorded costs.
for (const width of [1440]) {
  test(`${width}px desktop Spoons navigation opens searchable recorded costs`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/privacy");

    const nav = page.getByRole("navigation", { name: "Site navigation" });
    const spoons = nav.getByRole("link", { name: "Spoons", exact: true });
    await expect(spoons).toBeVisible();
    await expect(async () => {
      await spoons.click();
      await expect(page.getByRole("searchbox", { name: "Find a Spoons" })).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/spoons-value$/);
    await expect(nav.getByRole("link", { name: "Spoons", exact: true })).toHaveAttribute("aria-current", "page");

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
    await page.getByRole("button", { name: "Show all pubs" }).click();
    await expect(rows).toHaveCount(805);
    await expect(search).toHaveValue("");
    expect(errors).toEqual([]);
  });
}

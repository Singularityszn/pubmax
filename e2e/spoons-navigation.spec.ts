import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { parseSpoonsValuePack } from "@/lib/spoonsValue";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { openHeaderMore } from "./helpers/headerThemeControl";

// The ranking lists every pub in the imported edition except a closed one, as lib/spoonsValue.server.ts reads it.
const OPEN_PUBS = parseSpoonsValuePack(JSON.parse(readFileSync("public/data/spoonme/rows.json", "utf8")))!
  .rows.filter((row) => !row.venueId || !isVerifiedClosedVenue(row.venueId)).length;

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

    await search.fill("The Kentish Drovers");
    await expect(page.getByText("No pubs match this search.")).toBeVisible();
    await search.fill("no-such-pub-for-this-search");
    await expect(page.getByText("No pubs match this search.")).toBeVisible();
    // Every pub is reachable a page of 24 at a time.
    await page.getByRole("link", { name: "Show all pubs" }).click();
    await expect(page).toHaveURL(/\/spoons-value$/);
    await expect(search).toHaveValue("");
    const caption = page.locator(".spoonsTableCaption");
    await expect(caption).toHaveText(new RegExp(`^Showing 1 to 24 of ${OPEN_PUBS} matching pubs\\.`));
    await expect(rows).toHaveCount(24);
    const pages = page.getByRole("navigation", { name: "Spoons ranking pages" });
    await expect(pages).toContainText(`Page 1 of ${Math.ceil(OPEN_PUBS / 24)}`);
    const firstPub = await rows.first().locator("a").first().innerText();
    await pages.getByRole("link", { name: "Next" }).click();
    await expect(page).toHaveURL(/\/spoons-value\?page=2#spoons-ranking$/);
    await expect(caption).toHaveText(new RegExp(`^Showing 25 to 48 of ${OPEN_PUBS} matching pubs\\.`));
    await expect(rows).toHaveCount(24);
    await expect(rows.first()).not.toContainText(firstPub);
    expect(errors).toEqual([]);
  });
}

test("More opens Spoons before scripts arrive and stays open through hydration", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const scripts = Promise.withResolvers<void>();
  await page.route("**/_next/static/**", async (route) => {
    if (route.request().resourceType() === "script") await scripts.promise;
    await route.continue();
  });
  const trigger = page.getByRole("button", { name: "More pages" });
  const menu = page.getByRole("menu", { name: "More pages" });
  const spoons = menu.getByRole("menuitem", { name: /^Spoons/ });
  try {
    await page.goto("/tonight", { waitUntil: "commit" });
    await expect(trigger).toBeEnabled();
    await trigger.click();
    await expect(spoons).toBeVisible();
    await expect(spoons).toHaveAttribute("href", "/spoons-value");
    await spoons.focus();
  } finally {
    scripts.resolve();
  }
  await expect(menu.getByRole("menuitem", { name: /^Search/ })).toBeEnabled();
  await expect(spoons).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
});

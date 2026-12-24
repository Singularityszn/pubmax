import { expect, test, type Locator, type Page } from "@playwright/test";

import { priceBandLegendLabel } from "@/lib/priceBand";
import { installDeterministicMapBasemap } from "@/e2e/helpers/mapNetworkFixtures";
import { mobileMapShellControl, openMobileFilterRefinements } from "@/e2e/helpers/mobileMapShell";

const VIEWPORT = { width: 390, height: 844 };
// `/map` opens London, and the map key prints the open city's own band (#3072).
const LONDON = { city: "london" };

test.use({
  serviceWorkers: "block",
  launchOptions: {
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

test.beforeEach(async ({ page }) => {
  await installDeterministicMapBasemap(page);
  await page.setViewportSize(VIEWPORT);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

async function openFilters(page: Page): Promise<Locator> {
  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);

  const filtersButton = await mobileMapShellControl(page, "filters");
  await filtersButton.click();

  const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="filters"]');
  await expect(sheet).toBeVisible();
  await openMobileFilterRefinements(sheet);
  await expect(sheet.getByRole("group", { name: "Map view" })).toBeVisible({
    timeout: 45_000,
  });
  return sheet;
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 430, height: 932 },
]) {
  test(`${viewport.width}px Prices and places keeps the active map key for every lens`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const sheet = await openFilters(page);
    const mapViewGroup = sheet.getByRole("group", { name: "Map view" });
    const key = sheet.getByLabel("Map key");
    const heading = key.locator("#mapKeyPriceHeading");
    const rows = key.locator(".mapKeyPriceRows li");

    await heading.scrollIntoViewIfNeeded();
    await expect(key).toBeVisible();
    await expect(heading).toHaveText(
      "Pint prices and other venue price bands",
    );
    await expect(rows).toHaveText([
      `£${priceBandLegendLabel("cheap", LONDON)}; low for its venue type`,
      `££${priceBandLegendLabel("average", LONDON)}; middle for its venue type`,
      `£££${priceBandLegendLabel("expensive", LONDON)}; high for its venue type`,
      "?No pint or venue price on the map",
    ]);

    const noAlcoholIndex = page.waitForResponse(
      (candidate) =>
        candidate.url().includes("/api/price-submit?lens=no-alcohol") &&
        candidate.status() === 200,
    );
    await mapViewGroup
      .getByRole("button", { name: "No alcohol", exact: true })
      .click();
    await noAlcoholIndex;
    await expect(heading).toHaveText("No-alcohol price bands");
    await expect(rows.last()).toHaveText(
      "?No alcohol-free or soft drink price on the map",
    );
    await expect(key.locator(".mapKeyPriceRows")).not.toContainText("pint");
    await expect(key.locator(".mapKeyPriceRows")).not.toContainText(
      "venue type",
    );

    await mapViewGroup
      .getByRole("button", { name: "Food", exact: true })
      .click();
    await expect(heading).toHaveText("Food view");
    await expect(rows).toHaveText([
      "?Food pins and clusters stay grey",
    ]);
  });
}

test("390px zone figures state their calculation and assignment basis", async ({
  page,
}) => {
  const sheet = await openFilters(page);

  await expect(
    sheet.getByText(
      "Each zone figure is the median of the cheapest recorded pint price for pubs assigned to that zone.",
    ),
  ).toBeVisible();
  await expect(
    sheet.getByText(
      "Assignment uses each pub’s nearest station’s TfL fare zone. A figure appears after 10 priced pubs.",
    ),
  ).toBeVisible();
});

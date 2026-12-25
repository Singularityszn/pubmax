import { expect, test } from "./helpers/ownClientIp";
import { mobileMapShellControl } from "./helpers/mobileMapShell";

const MOBILE = { width: 390, height: 844 };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  await page.setViewportSize(MOBILE);
});

test("Explore search filters suggestions, keeps pins, and clears only the query", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.route("**/api/citymcp/status**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        asOf: null,
        weather: null,
        tubeLines: [],
        signals: [],
      }),
    }),
  );
  const response = await page.goto("/map?food=1");
  expect(response?.status()).toBe(200);
  await expect(page.locator(".mapLoading")).toBeHidden({ timeout: 45_000 });

  await (await mobileMapShellControl(page, "search")).click();
  // The field suggests pubs as it is typed in, so it is a combobox, not a
  // bare searchbox (components/map/MapSearchSuggest.tsx).
  const search = page.getByRole("combobox", { name: "Search pubs" });
  await expect(search).toBeVisible({ timeout: 20_000 });
  const canvas = page.locator(".mapCanvasWrap");
  await expect.poll(async () => Number(await canvas.getAttribute("data-venue-count")))
    .toBeGreaterThan(0);
  const pinCount = Number(await canvas.getAttribute("data-venue-count"));
  expect(pinCount).toBeGreaterThan(0);
  await search.fill("Definitely no such London pub 987654");

  await expect(page.locator(".mapCanvasWrap")).toBeVisible();
  await expect(page).toHaveURL(/q=Definitely\+no\+such\+London\+pub\+987654/);
  await expect.poll(async () => Number(await canvas.getAttribute("data-venue-count")))
    .toBeGreaterThanOrEqual(pinCount);
  const suggestions = page.getByRole("listbox", { name: "Search suggestions" });
  await expect(suggestions).toBeVisible();
  await expect(suggestions.getByRole("option")).toHaveCount(0);
  await expect(page.getByTestId("map-search-no-results")).toBeVisible();

  await expect(page.locator(".citySuggestBanner, .mapToolbarSearchStatus")).toHaveCount(0);
  await expect(page.locator(".mobileMapChrome > :visible")).toHaveCount(1);
  await expect(page.locator(".exploreMapDock")).toBeHidden();

  const clear = page.getByRole("button", { name: "Clear search" });
  const clearBox = await clear.boundingBox();
  expect(clearBox, "Clear search should have a layout box").not.toBeNull();
  expect(Math.round(clearBox?.width ?? 0)).toBeGreaterThanOrEqual(44);
  expect(Math.round(clearBox?.height ?? 0)).toBeGreaterThanOrEqual(44);

  await clear.click();
  await expect(search).toHaveValue("");
  await expect
    .poll(() => {
      const url = new URL(page.url());
      return {
        food: url.searchParams.get("food"),
        query: url.searchParams.get("q"),
      };
    })
    .toEqual({ food: "1", query: null });

  // Suggestions follow the query while map pins keep the food-filtered set.
  await search.fill("German Gymnasium");
  await expect(page).toHaveURL(/q=German\+Gymnasium/);
  await expect(suggestions.getByRole("option", { name: /German Gymnasium/ }).first()).toBeVisible();
  await expect.poll(async () => Number(await canvas.getAttribute("data-venue-count")))
    .toBeGreaterThanOrEqual(pinCount);
});

test("a beer search ranks all of London, not only the pubs the map has shown", async ({ page, request }) => {
  const { prices } = await (await request.get("/api/map-search?beer=guinness")).json() as { prices: [string, number][] };
  const lowest = Math.min(...prices.map(([, price]) => price));

  await page.goto("/map");
  await expect(page.locator(".mapLoading")).toBeHidden({ timeout: 45_000 });
  await (await mobileMapShellControl(page, "search")).click();
  const search = page.getByRole("combobox", { name: "Search pubs" });
  await expect(page.getByRole("option", { name: "Guinness", exact: true })).toHaveCount(1);
  await search.fill("guin");
  const pint = page.getByRole("option", { name: "Guinness", exact: true });
  await expect(pint).toBeVisible();
  await search.press("ArrowDown");
  await expect(pint).toHaveAttribute("aria-selected", "true");
  await search.press("Enter");
  await expect(search).toHaveValue("Guinness");

  const rows = page.getByRole("group", { name: "Cheapest Guinness" }).getByRole("button");
  await expect(rows).toHaveCount(6);
  await expect(rows.first()).toContainText(`£${lowest.toFixed(2)}`);
});

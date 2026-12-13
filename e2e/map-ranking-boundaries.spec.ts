import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { listEnabledCities } from "../lib/cities";
import { rowsFromSlimPayload } from "../lib/slimPayload";
import { expectMapLoadingFrameReleased, mobileMapShellControl } from "./helpers/mobileMapShell";

test.use({ serviceWorkers: "block" });

type FixtureVenue = {
  id: string;
  name: string;
  area: string;
  pintPrice?: number;
  lat?: number;
  venueKind?: "pub" | "bar" | "restaurant";
};

async function searchFixture(page: Page, loaded: FixtureVenue[], indexed: FixtureVenue[]) {
  const core = JSON.parse(await readFile("public/data/venues_slim.core.json", "utf8"));
  const base = (rowsFromSlimPayload(core) as Array<Record<string, unknown>>).find((row) => !row.kind || row.kind === "pub");
  const rows = loaded.map((venue) => ({
    ...base, id: venue.id, name: venue.name, sourceName: undefined, kind: venue.venueKind ?? "pub",
    lat: venue.lat ?? 51.5147, lng: -0.12, locality: venue.area, borough: "Westminster",
    cheapestPrice: venue.pintPrice ?? null, priceSource: undefined, priceObservedAt: undefined,
    ...(venue.venueKind === "bar" || venue.venueKind === "restaurant" ? {
      anchorLabel: venue.venueKind === "bar" ? "Cocktail" : "Meal",
      anchorObservedAt: "2026-12-01", anchorSourceUrl: "https://example.com/menu",
      ...(venue.venueKind === "restaurant" ? { anchorCourse: "mains" } : {}),
    } : {}),
  }));
  const manifest = JSON.parse(await readFile("public/data/venues_slim.manifest.json", "utf8"));
  await page.route(/\/data\/venues_slim\.manifest\.json(?:\?.*)?$/, (route) => route.fulfill({ json: {
    ...manifest,
    shards: [{ id: "fixture", core: true, partition: "grid", url: "/data/venues_slim.core.json",
      count: rows.length, bbox: [-0.4, 51.3, 0.2, 51.8] }],
  } }));
  await page.route("**/data/venues_slim.json", (route) => route.fulfill({ json: { ...core, rows } }));
  await page.route(/\/data\/venues_slim\.(?!manifest\.)[^/?]+\.json(?:\?.*)?$/, (route) =>
    route.fulfill({ json: { ...core, rows } }));
  await page.addInitScript(({ cities, indexed }) => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax.surface.v1:map-search-index:v8", JSON.stringify({
      storedAt: Date.now(), value: { cities, venues: indexed.map((venue) => ({
        ...venue, cityId: "london", venueKind: venue.venueKind ?? "pub",
      })) },
    }));
  }, { cities: listEnabledCities().map((city) => ({ id: city.id, name: city.displayName })), indexed });
}

for (const width of [1280, 390]) {
  test(`Pints ranks a sourced pub above nearer unpriced pubs, bars and food at ${width}px`, async ({ page }, info) => {
    const rows: FixtureVenue[] = [
      { id: "venue-kind-bar", name: "Fixture Cocktails", area: "Westminster", venueKind: "bar", pintPrice: 10, lat: 51.52 },
      { id: "venue-kind-food", name: "Fixture Kitchen", area: "Westminster", venueKind: "restaurant", pintPrice: 12, lat: 51.52 },
      { id: "venue-kind-unpriced", name: "Fixture Unpriced Arms", area: "Westminster", lat: 51.52 },
      { id: "venue-kind-priced", name: "Fixture Priced Arms", area: "Westminster", pintPrice: 5.2, lat: 51.54 },
    ];
    await searchFixture(page, rows, rows);
    const search = await openSearch(page, "beer", width);
    await search.fill("fixture");
    const options = page.getByRole("group", { name: "Venues", exact: true }).getByRole("option");
    await expect(options.first()).toHaveAttribute("data-venue-id", "venue-kind-priced");
    await expect(options.nth(1)).toHaveAttribute("data-venue-id", "venue-kind-unpriced");
    await expect(options.first()).toContainText("£5.20");
    await expect(options.filter({ hasText: "Fixture Kitchen" })).toContainText("Restaurant");
    await search.press("ArrowDown");
    await expect(search).toHaveAttribute("aria-activedescendant", await options.first().getAttribute("id") ?? "");
    await page.screenshot({ path: info.outputPath("pints-kind-order.png"), fullPage: true });
  });
}

async function openSearch(page: Page, drink: string, width = 1280) {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
  await page.goto(`/map?drink=${drink}`);
  await expectMapLoadingFrameReleased(page);
  if (width < 1024) await (await mobileMapShellControl(page, "search")).click();
  return page.getByRole("combobox").first();
}

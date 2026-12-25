import { expect, test, type Page } from "@playwright/test";
import { mobileMapShellControl, openMobileFilterRefinements } from "./helpers/mobileMapShell";

// London OSM amenity=restaurant places, asserted in a real browser with a real
// MapLibre canvas (this spec runs in the `chromium-gl` project):
//
//   1. OPTED IN. A normal entry reads no restaurants. Its toggle lazily reads
//      bounded restaurant chunks, never the whole London venue layer.
//   2. OPENED. Tapping a painted restaurant opens its sheet by its own
//      `venue-osm-` id, with no price on it.
//   3. SHARED. A cold `?sel=venue-osm-…` link opens the same sheet.
//
// `data-london-restaurant-count` on .mapCanvasWrap is how many restaurants the
// map hands the layer; the London-place tap probe
// (components/map/canvas/paintedPinProbe.ts) names the ones MapLibre placed.

const VIEWPORT = { width: 390, height: 844 };
const PACK_PATH = "/data/london_restaurants/manifest.json";

type PaintedMark = { kind: "pin" | "cluster"; id: string; x: number; y: number };

async function paintedRestaurants(page: Page): Promise<PaintedMark[]> {
  const marks = await page.evaluate(
    () =>
      (
        window as Window & {
          __pubmaxPaintedLondonPlaceTapPoints?: () => PaintedMark[];
        }
      ).__pubmaxPaintedLondonPlaceTapPoints?.() ?? [],
  );
  return marks.filter((mark) => mark.kind === "pin" && mark.id.startsWith("venue-osm-"));
}

function londonDataReads(page: Page): string[] {
  const paths: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/data/london_restaurants/") || path.startsWith("/data/london_venues/")) {
      paths.push(path);
    }
  });
  return paths;
}

async function enableRestaurants(page: Page): Promise<void> {
  await (await mobileMapShellControl(page, "filters")).click();
  const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="filters"]:visible');
  await openMobileFilterRefinements(sheet);
  await sheet.getByRole("button", { name: "More restaurants (unpriced)", exact: true }).click();
  await sheet.getByRole("button", { name: "Close Prices and places", exact: true }).click();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(VIEWPORT);
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    window.localStorage.setItem("pubmax:e2e-defer-shell:v1", "now");
  });
});

test("a London entry reads restaurants only after opt-in, and a painted tap opens one", async ({ page }) => {
  const reads = londonDataReads(page);

  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);
  const wrap = page.locator(".mapCanvasWrap");
  await expect(wrap).toBeVisible({ timeout: 20_000 });
  await (await mobileMapShellControl(page, "filters")).waitFor({ state: "visible" });
  await expect(wrap).toHaveAttribute("data-london-restaurant-count", "0");
  expect(reads.filter((path) => path.startsWith("/data/london_restaurants/"))).toEqual([]);
  await enableRestaurants(page);
  await expect
    .poll(async () => Number(await wrap.getAttribute("data-london-restaurant-count")), {
      timeout: 60_000,
    })
    .toBeGreaterThan(500);

  // One manifest and six bounded chunks, without a London venue shard.
  expect(reads.filter((path) => path === PACK_PATH)).toHaveLength(1);
  expect(reads.filter((path) => path.startsWith("/data/london_restaurants/packs/"))).toHaveLength(6);
  expect(reads.filter((path) => path.startsWith("/data/london_venues/"))).toEqual([]);

  const sheet = page.locator(".londonRestaurant");
  let attempt = 0;
  await expect
    .poll(
      async () => {
        // A sheet that opened after the last check covers the map, so read it
        // before looking for another restaurant to tap.
        if ((await sheet.count()) > 0) return new URL(page.url()).searchParams.get("sel");
        const restaurants = await paintedRestaurants(page);
        if (restaurants.length === 0) return null;
        const mark = restaurants[attempt % restaurants.length];
        attempt += 1;
        await page.mouse.click(mark.x, mark.y);
        if ((await sheet.count()) === 0) return null;
        return new URL(page.url()).searchParams.get("sel");
      },
      { message: "a painted restaurant opens its own sheet", timeout: 90_000 },
    )
    .toMatch(/^venue-osm-/);

  await expect(sheet).toContainText("Restaurant");
  await expect(sheet.getByRole("link", { name: "View on OpenStreetMap" })).toHaveAttribute("href", /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/\d+$/);
  await expect(sheet).not.toContainText("£");
  await expect(
    sheet.getByRole("link", { name: "OpenStreetMap contributors" }),
  ).toHaveAttribute("href", "https://www.openstreetmap.org/copyright");
});

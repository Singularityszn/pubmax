import { expect, type Page } from "@playwright/test";
import { test } from "./helpers/ownClientIp";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { mobileMapShellControl, openMobileFilterRefinements } from "./helpers/mobileMapShell";

// London OSM amenity=restaurant places, asserted in a real browser with a real
// MapLibre canvas (this spec runs in the `chromium-gl` project):
//
//   1. OPTED IN. A normal entry reads no restaurants. Its toggle lazily reads
//      bounded restaurant chunks, never the whole London venue layer.
//   2. OPENED. Tapping a painted restaurant opens its sheet by its own
//      `venue-osm-` id. Prices are confined to the optional drinks menu.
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
  await sheet.getByRole("button", { name: "More restaurants", exact: true }).click();
  await sheet.getByRole("button", { name: "Close Prices and places", exact: true }).click();
}

test.beforeEach(async ({ page }) => {
  await installDeterministicMapBasemap(page, { singleRasterTile: true });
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

test("London search opens the club tariff with its access warning and separate Guinness measures", async ({ page }) => {
  const reads = new Set<string>();
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/drinks") || path.includes("/uk_prices/")) reads.add(path);
  });
  await page.goto("/map");
  await (await mobileMapShellControl(page, "search")).click();
  const field = page.getByRole("combobox", { name: "Search pubs" });
  await field.fill("National Liberal Club");
  const menus = page.getByRole("group", { name: "Drinks menus" });
  await expect(menus.getByRole("option", { name: /National Liberal Club/ })).toBeVisible();
  await field.press("Enter");
  await expect(page).toHaveURL(/\/pubs\/venue-osm-w369231406$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("National Liberal Club");
  await expect(page.getByText(/Check with the club that you can get in/)).toBeVisible();
  await page.getByRole("searchbox", { name: "Search drinks" }).fill("Guinness");
  const list = page.locator(".restaurantDrinkList");
  await expect(list.locator("li")).toHaveCount(2);
  await expect(list).toContainText("Admission and tariff eligibility unconfirmed");
  await expect(list.locator("li").filter({ hasText: "Half pint" })).toContainText("£3.50");
  await expect(list.locator("li").filter({ hasText: "£7.00" })).toContainText("Pint");
  expect([...reads]).toEqual(["/api/venue/venue-osm-w369231406/drinks"]);
});

test("a café page uses its own branch, preserves the price terms and resets search on the next visit", async ({ page }) => {
  const cafe = "/pubs/venue-osm-n5793290581";
  const response = await page.goto(cafe);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Comptoir Café & Wine");
  const list = page.locator(".restaurantDrinkList");
  await expect(list.locator("li")).toHaveCount(20);
  await expect(list).toContainText("Discretionary service charge of 12.5%");
  await page.getByRole("searchbox", { name: "Search drinks" }).fill("No such drink here");
  await expect(page.getByText("No matching drinks.")).toBeVisible();
  await page.goto("/pubs/venue-osm-n331880909");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Urban Social Coffee");
  await expect(page.getByText(/236, Upper Street/)).toBeVisible();
  await expect(list.locator("li")).toHaveCount(20);
});

test("a shared restaurant shows prices on open and searches later pages without a bulk download", async ({ page }) => {
  const priceReads: string[] = [];
  page.on("request", (req) => {
    const { pathname } = new URL(req.url());
    if (pathname.includes("/uk_prices/") || pathname.endsWith("/drinks")) priceReads.push(pathname);
  });
  await page.goto("/map?sel=venue-osm-w217876210");
  const sheet = page.locator('[data-london-restaurant="venue-osm-w217876210"]');
  const menu = sheet.locator(".restaurantDrinkList");
  await expect(menu).toBeVisible();
  await expect(menu.locator("li")).toHaveCount(20);
  await expect(menu).toContainText("£");
  await expect(sheet.locator(".londonRestaurantHead")).not.toContainText("£");
  await sheet.getByRole("searchbox", { name: "Search drinks" }).fill("Leclerc Briant");
  await expect(menu).toContainText("Leclerc Briant NV Reserve Extra Brut");
  await expect(menu).toContainText("£97.00");
  expect(new Set(priceReads)).toEqual(new Set(["/api/venue/venue-osm-w217876210/drinks"]));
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
  await expect(sheet.locator(".londonRestaurantHead")).not.toContainText("£");
  const outside = await sheet.evaluate((element) => {
    const copy = element.cloneNode(true) as HTMLElement;
    copy.querySelector(".restaurantDrinks")?.remove();
    return copy.textContent;
  });
  expect(outside).not.toContain("£");
  await expect(
    sheet.getByRole("link", { name: "OpenStreetMap contributors" }),
  ).toHaveAttribute("href", "https://www.openstreetmap.org/copyright");
});

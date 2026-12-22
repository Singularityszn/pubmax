import { test, expect, type Page } from "@playwright/test";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { ACCOUNTS, signInForPlanner } from "./helpers/authDoubles";
import { openNearbyListFromMobileMap, openPlanFromMobileMap } from "./helpers/mobileMapShell";
import { expectHydrated } from "./helpers/streamedPage";

// Mobile bottom-tab navigation coverage. The assertions deliberately target
// route DOM and accessible controls, never MapLibre's canvas or WebGL state.

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    // Keep the global first-run tour from intercepting the tab bar.
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    // Keep the map's separate, session-scoped story overlay from intercepting
    // the same tab bar when a test starts on /map.
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

function primaryNav(page: Page) {
  return page.getByRole("navigation", { name: "Primary" });
}

test.describe("Nearby price evidence on a phone", () => {
  test.use({ hasTouch: true });

  for (const theme of ["light", "dark"] as const) {
    test(`readers see price-only evidence-free results in both views, ${theme}`, async ({ page }) => {
      await page.clock.setFixedTime(new Date("2026-12-01T12:00:00Z"));
      await page.addInitScript((value) => localStorage.setItem("pubmax-theme", value), theme);
      await installDeterministicMapBasemap(page);
      // The network fixture is the independent price and provenance contract.
      await page.route("**/data/{nearby_london_prices,venues_slim}.json*", (route) => route.fulfill({ json: [
        { id: "venue-a3iffy", name: "Hercules Pillars", lat: 51.5158, lng: -0.120874,
          borough: "Westminster", cheapestPrice: 4.5, measure: "pint",
          priceSource: "Pub menu", priceObservedAt: "2026-11-30" },
        { id: "venue-k9pxln", name: "Crown & Anchor", lat: 51.5269, lng: -0.137111,
          borough: "Westminster", cheapestPrice: 5, measure: "pint",
          priceSource: "Venue website", priceObservedAt: "2026-11-29" },
      ] }));
      await page.goto("/nearby");
      const map = page.getByRole("region", { name: "Map of listed pint prices" });
      await expect(map).toHaveCount(0);
      await page.getByRole("searchbox", { name: "Search pubs or areas" }).fill("Westminster");
      const list = page.getByRole("list", { name: "Listed pint prices" });
      await expect(list.getByRole("link")).toHaveCount(2);
      for (const view of ["list", "map"] as const) {
        if (view === "map") {
          await page.getByRole("button", { name: "View map" }).tap();
          await expect(map.getByRole("link", { name: /^Hercules Pillars, £4.50/ })).toBeVisible();
        }
        await expect(page.getByRole("main")).not.toContainText("Pub menu");
        await expect(page.getByRole("main")).not.toContainText("Venue website");
        await expect(page.locator(".nearbySources, .nearbyRows time, .nearbyMap time")).toHaveCount(0);
        const accessible = await page.getByRole("main").ariaSnapshot();
        expect(accessible).not.toContain("30 Nov 2026");
        expect(accessible).not.toContain("Pub menu");
      }
      await map.getByRole("link", { name: /^Hercules Pillars, £4.50/ }).tap();
      await expect(page.getByRole("heading", { name: "Hercules Pillars", exact: true })).toBeVisible();
    });
  }
});

test.describe("mobile bottom-tab navigation", () => {

  test("leaves under the planner bottom sheet and returns when it closes", async ({ page }) => {
    await page.goto("/map");

    const nav = primaryNav(page);
    await expect(nav).toBeVisible();
    await expect(nav).toHaveCSS("opacity", "1");

    await openPlanFromMobileMap(page);
    await expect(page.locator(".appShell")).toHaveClass(/planning-open/, { timeout: 20_000 });
    await expect(page.locator(".mapDrawer.left")).toHaveClass(/open/);
    await expect(nav).toBeHidden();

    await page.getByRole("dialog", { name: "Plan a pub crawl" }).getByRole("button", { name: "Close and return to the map" }).click();
    await expect(page.locator(".appShell")).not.toHaveClass(/planning-open/);
    await expect(nav).toHaveCSS("opacity", "1");
  });

  test.describe("a touch phone", () => {
    // The root sends a coarse-pointer phone to the map. A narrow desktop
    // window keeps the landing page (public/theme-init.js).
    test.use({ hasTouch: true });

    for (const width of [390, 440]) {
      test(`a fresh phone visit opens Explore on the map at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 894 });
        await installDeterministicMapBasemap(page);
        await page.goto("/", { waitUntil: "commit" });
        await expect(page).toHaveURL(/\/map#explore$/);
        const dock = primaryNav(page);
        await expect(dock.getByRole("link")).toHaveText(["Explore", "Vibes", "Social"]);
        await expect(dock.getByRole("link", { name: "Explore" })).toHaveAttribute("aria-current", "page");
        await openNearbyListFromMobileMap(page);
        await expect(page.getByRole("searchbox", { name: "Search pubs or areas" })).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL(/\/map#explore$/);
      });
    }
  });

  test("the map opens the Nearby list and its optional map", async ({ page }) => {
    await installDeterministicMapBasemap(page);
    await page.goto("/tonight");

    await primaryNav(page).getByRole("link", { name: "Explore", exact: true }).click();
    await openNearbyListFromMobileMap(page);
    await expect(page).toHaveURL(/\/nearby$/);
    const search = page.getByRole("searchbox", { name: "Search pubs or areas" });
    await expect(search).toBeVisible();
    const map = page.getByRole("region", { name: "Map of listed pint prices" });
    await expect(map).toHaveCount(0);
    await expectHydrated(search);
    await search.fill("Hercules Pillars");
    const list = page.getByRole("list", { name: "Listed pint prices" });
    await expect(list.getByRole("link", { name: "Hercules Pillars", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "View map" }).click();
    await expect(map.getByRole("link", { name: /^Hercules Pillars, £/ })).toBeVisible();
    await page.getByRole("button", { name: "View list" }).click();
    await expect(search).toHaveValue("Hercules Pillars");
    await list.getByRole("link", { name: "Hercules Pillars", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Hercules Pillars", exact: true })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/map$/);
    await page.goBack();
    await expect(search).toHaveValue("Hercules Pillars");
  });

  test("Nearby logs a price in the city chosen from Places", async ({ page }) => {
    test.slow();
    await installDeterministicMapBasemap(page);
    await page.goto("/places?city=manchester");
    await page.getByTestId("places-set-city").click();
    await expect(page.getByText("The map and Near now open on Manchester.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Create", exact: true })).toHaveCount(0);

    await primaryNav(page).getByRole("link", { name: "Explore", exact: true }).click();
    await expect(page).toHaveURL(/\/map\/manchester#explore$/);
    await openNearbyListFromMobileMap(page);
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(page.getByRole("combobox", { name: "City" })).toHaveValue("manchester");
    await page.getByRole("link", { name: "Log a price", exact: true }).click();
    await expect(page).toHaveURL(/\/map\/manchester\?(?:contribute=price|log=1)$/);
    const picker = page.getByRole("list", { name: "Pubs near the map centre" });
    await expect(picker).toBeVisible({ timeout: 45_000 });
    await expect(picker.getByRole("button", { name: /The Bank/ })).toBeVisible();
    await expect(picker.getByRole("button", { name: /Dolphin Tavern|Enterprise/ })).toHaveCount(0);
  });

  for (const width of [390, 440]) {
    test(`Vibes opens the crawl builder in one more tap at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      // Signed in from the first load, so the planner test can resume an account-owned draft.
      // A session that reaches a guest's tab counts as somebody else until this tab's own sign-in shows otherwise.
      await page.clock.setFixedTime(new Date("2026-01-15T10:00:00Z"));
      await signInForPlanner(page);
      await page.goto("/today");
      const dock = primaryNav(page);
      await expect(dock.getByRole("link")).toHaveText(["Explore", "Vibes", "Social"]);
      await expect(dock.locator('[aria-current="page"]')).toHaveText("Vibes");
      if (width === 440) {
        // The draft in progress is the signed-in account's own, written once the tab is bound to it.
        await expect.poll(() => page.evaluate(() => sessionStorage.getItem("pubmax:tab-account-owner:v1"))).toBe(ACCOUNTS.A.id);
        await page.evaluate((owner) => localStorage.setItem("pubmax_account_owner", owner), ACCOUNTS.A.id);
        await page.evaluate(() => sessionStorage.setItem("pubmaxx:plan-draft:v1", JSON.stringify({
          title: "Dock fixture", creatorName: "", startTime: "", conciergeQuery: "", entryMode: "manual",
          stops: [{ key: 1, venueId: "venue-a3iffy", venueName: "Hercules Pillars" }],
        })));
      }
      await dock.getByRole("link", { name: "Vibes" }).click();
      await expect(page).toHaveURL(/\/tonight$/);
      const entry = page.getByRole("link", { name: "Plan a pub crawl" }).first();
      await expect(entry).toBeInViewport();
      await entry.click();
      await expect(page).toHaveURL(/\/plan(?:\?city=london)?$/);
      await expect(dock.locator('[aria-current="page"]')).toHaveText("Vibes");
      if (width === 440) await expect(page.locator("#plan-title")).toHaveValue("Dock fixture");
    });
  }

  // The Moment composer keeps its route and its way back now that Social and
  // You carry its door (the floating create action left on 1 Nov 2026).
  test("the Moment route opens with its return path", async ({ page }) => {
    await page.goto("/moment?returnTo=%2Fmap");

    await expect(page).toHaveURL(/\/moment\?returnTo=%2Fmap$/);
    await expect(page.getByRole("heading", { name: "Keep this one." })).toBeVisible();
    await expect(page.getByRole("link", { name: "Log a Pint Drop" })).toHaveAttribute("href", "/map?log=1");
    await expect(page.getByRole("link", { name: "Back", exact: true })).toHaveAttribute("href", "/map");
  });

  test("You opens the owned profile from the Nearby avatar", async ({ page }) => {
    await page.goto("/nearby");

    await page.getByRole("link", { name: "You", exact: true }).click();

    await expect(page).toHaveURL(/\/u\/you$/, { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Your profile" })).toBeVisible();
  });
});

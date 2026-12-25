import { expect, test, type Page } from "@playwright/test";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";

import {
  desktopPlannerDrawer,
  desktopVenueDrawer,
  expectSoleDesktopDrawer,
  openPlanOptions,
  planStops,
} from "./helpers/mapSurfaceDrawers";
import {
  expectMapToolbarReady,
} from "./helpers/mapToolbar";
import { expectMobileMapShellReady } from "./helpers/mobileMapShell";

const DESKTOP = { width: 1440, height: 900 };

async function prepareMap(page: Page, viewport = DESKTOP): Promise<void> {
  await page.setViewportSize(viewport);
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem(
      "pubmax:map-first-visit-arrival:v1",
      "dismissed",
    );
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax:citySuggestDismiss:v1", "1");
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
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
  await page.route("**/api/whats-on**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        servedAt: new Date().toISOString(),
        rows: [],
        asOf: null,
        sourceObservedAt: null,
        sourceFreshnessKind: "unknown",
      }),
    }),
  );
}

async function openMap(page: Page, path = "/map"): Promise<void> {
  const response = await page.goto(path, { waitUntil: "domcontentloaded" });
  expect(response?.status()).toBe(200);
  const viewport = page.viewportSize();
  if (viewport && viewport.width <= 640) {
    await expectMobileMapShellReady(page, 60_000);
    return;
  }
  await expectMapToolbarReady(page);
}

function planner(page: Page) {
  return desktopPlannerDrawer(page);
}

function venue(page: Page) {
  return desktopVenueDrawer(page);
}

async function expectSoleDrawer(
  page: Page,
  owner: "planner" | "venue",
  timeout = 90_000,
): Promise<void> {
  await expectSoleDesktopDrawer(page, owner, timeout);
}

test.describe("one Map surface history owner", () => {
  test.use({ serviceWorkers: "block" });
  test.setTimeout(120_000);

  // All exits dismiss the same planner. Check the empty URL once as well.
  for (const [exit, populated] of [
    ["toggle", false], ["toggle", true], ["map", true], ["home", true], ["escape", true],
  ] as const) {
    test(`${exit} closes a ${populated ? "populated" : "bare"} heritage build through reload`, async ({ page }) => {
      await prepareMap(page, exit === "map" ? { width: 768, height: 1024 } : DESKTOP);
      const stops = populated ? "&pubs=venue-1ufn31x,venue-1t8siin" : "";
      await openMap(page, `/map?mode=build&plan=1&style=heritage&max=6${stops}`);
      await expectSoleDrawer(page, "planner");
      if (exit === "toggle") await page.locator(".mapToolbar").getByRole("button", { name: "Close plan" }).click();
      else if (exit === "map") await planner(page).locator(".plannerMapButton").click();
      else if (exit === "home") await planner(page).locator(".surfaceNavHome").click();
      else await page.keyboard.press("Escape");
      await expect(planner(page)).toHaveAttribute("aria-hidden", "true");
      await expect.poll(() => new URL(page.url()).searchParams.has("plan")).toBe(false);
      await page.reload({ waitUntil: "domcontentloaded" });
      await expectMapToolbarReady(page);
      await expect(planner(page)).toHaveAttribute("aria-hidden", "true");
      expect(new URL(page.url()).searchParams.get("style")).toBe("heritage");
      expect(new URL(page.url()).searchParams.get("max")).toBe("6");
      if (populated) {
        expect(new URL(page.url()).searchParams.get("pubs")).toBe("venue-1ufn31x,venue-1t8siin");
      }
    });
  }

  test("a venue replacing a populated planner shares and reloads with the planner closed", async ({ page }) => {
    await prepareMap(page);
    await openMap(page, "/map?mode=build&plan=1&style=heritage&pubs=venue-1ufn31x,venue-1t8siin");
    await expectSoleDrawer(page, "planner");
    await planStops(planner(page)).first().getByRole("button").first().click();
    await expectSoleDrawer(page, "venue");
    await expect.poll(() => new URL(page.url()).searchParams.has("plan")).toBe(false);
    const sharedUrl = page.url();
    expect(new URL(sharedUrl).searchParams.get("sel")).toBe("venue-1ufn31x");
    await openMap(page, sharedUrl);
    await expectSoleDrawer(page, "venue");
    expect(new URL(page.url()).searchParams.get("pubs")).toBe("venue-1ufn31x,venue-1t8siin");
  });

  test("a restored planner keeps saved filters, even ones the address cannot hold, through a close and a reload", async ({ page }) => {
    const SESSION = "pubmaxx.mobile-map-session.v1";
    const savedFilters = () => page.evaluate((key) => {
      const raw = window.localStorage.getItem(key);
      const filters = raw ? JSON.parse(raw).filters : null;
      return filters ? { outdoor: filters.requireOutdoorSeating === true, dog: filters.requireDogFriendly === true, stepFree: filters.requireStepFree === true, garden: filters.requireBeerGarden === true, max: filters.maxPrice, style: filters.crawlStyle } : null;
    }, SESSION);
    await prepareMap(page);
    await openMap(page);
    await expect.poll(() => page.evaluate((key) => window.localStorage.getItem(key) !== null, SESSION)).toBe(true);
    // Save filters the address does not encode, and leave the planner open, as a returning reader would.
    // The live map rewrites its own session as it settles and unloads, so the seed is written at the
    // start of the next document, before the map reads it, and only once.
    const session = await page.evaluate((key) => JSON.parse(window.localStorage.getItem(key)!), SESSION);
    session.filters = { ...session.filters, requireOutdoorSeating: true, requireDogFriendly: true, requireStepFree: true, maxPrice: 6, crawlStyle: "heritage" };
    session.openSheet = "planner";
    await page.addInitScript(({ key, value }) => {
      if (window.sessionStorage.getItem("e2e:map-session-seeded")) return;
      window.sessionStorage.setItem("e2e:map-session-seeded", "1");
      window.localStorage.setItem(key, value);
    }, { key: SESSION, value: JSON.stringify(session) });

    await openMap(page);
    await expectSoleDrawer(page, "planner");
    const expectedFilters = { outdoor: true, dog: true, stepFree: true, garden: false, max: 6, style: "heritage" };
    expect(await savedFilters()).toEqual(expectedFilters);

    await page.locator(".mapToolbar").getByRole("button", { name: "Close plan" }).click();
    await expect(planner(page)).toHaveAttribute("aria-hidden", "true", { timeout: 30_000 });
    await expect.poll(savedFilters).toEqual(expectedFilters);
    expect(new URL(page.url()).search).toBe("");

    await page.locator(".mapToolbar").getByRole("button", { name: "Plan a night" }).click();
    await expectSoleDrawer(page, "planner");
    expect(new URL(page.url()).search).toBe("");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expectMapToolbarReady(page);
    await expectSoleDrawer(page, "planner");
    await expect.poll(savedFilters).toEqual(expectedFilters);
    await page.locator(".mapToolbar").getByRole("button", { name: "Close plan" }).click();
    await expect(planner(page)).toHaveAttribute("aria-hidden", "true", { timeout: 30_000 });
    await expect.poll(savedFilters).toEqual(expectedFilters);
    expect(new URL(page.url()).searchParams.has("plan")).toBe(false);

    await page.reload({ waitUntil: "domcontentloaded" });
    await expectMapToolbarReady(page);
    await expect(planner(page)).toHaveAttribute("aria-hidden", "true");
    await expect.poll(savedFilters).toEqual(expectedFilters);
  });

  test("loaded crawl browser Back restores populated planner", async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize(DESKTOP);
    await page.addInitScript(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
      window.localStorage.setItem("pubmax-tour-v1-done", "1");
      window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
      window.localStorage.setItem(
        "pubmax:map-first-visit-arrival:v1",
        "dismissed",
      );
      window.sessionStorage.setItem("pubmax:citySuggestDismiss:v1", "1");
    });
    await page.route("**/api/whats-on**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          servedAt: new Date().toISOString(),
          rows: [],
          asOf: null,
          sourceObservedAt: null,
          sourceFreshnessKind: "unknown",
        }),
      }),
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openMap(page, "/map?history-loaded-crawl=1");

    const onboarding = page.getByRole("dialog", { name: "Start with a story" });
    await expect(onboarding).toBeVisible({ timeout: 20_000 });
    await onboarding
      .getByRole("button", {
        name: "Load the Victorian Soho crawl, 5 stops",
      })
      .click();

    await expectSoleDrawer(page, "venue");
    await page.goBack();

    await expect(async () => {
      await expectSoleDrawer(page, "planner");
      await expect(planStops(planner(page))).toHaveCount(5, {
        timeout: 2_000,
      });
    }).toPass({ timeout: 60_000 });
  });
});

test.describe("map surface lanes preserve existing journeys", () => {
  test.use({ serviceWorkers: "block" });

test('planner route reversal survives venue inspection and Back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    localStorage.setItem('pubmax-theme', 'light');
    localStorage.setItem('pubmax-tour-v1-done', '1');
    localStorage.setItem('pubmax:map-first-visit-arrival:v1', 'dismissed');
    sessionStorage.setItem('pubmax_onboarding_dismissed', '1');
  });
  await installDeterministicMapBasemap(page);
  await page.goto('/map?mode=build&plan=1&q=Soho&pubs=venue-1ufn31x,venue-1t8siin,venue-xiesdn,venue-phqazo,venue-15i2wst');
  await expectSoleDesktopDrawer(page, 'planner');
  const planner = desktopPlannerDrawer(page);
  const stops = planStops(planner);
  await expect(stops).toHaveCount(5);
  const names = planner.locator('.planColumnName');
  const initial = await names.allTextContents();
  await openPlanOptions(planner);
  await planner.getByRole('button', { name: 'Reverse route', exact: true }).click();
  const reversed = [...initial].reverse();
  await expect(names).toHaveText(reversed);
  await stops.first().getByRole('button').first().click();
  await expectSoleDesktopDrawer(page, 'venue');
  await page.keyboard.press('Escape');
  await expectSoleDesktopDrawer(page, 'planner');
  await expect(stops).toHaveCount(5);
  await expect(names).toHaveText(reversed);
  expect(new URL(page.url()).searchParams.get('q')).toBe('Soho');
  await stops.first().getByRole('button').first().click();
  await expectSoleDesktopDrawer(page, 'venue');
});

test('a pub added on desktop stays on the map, and Undo puts a removed stop back', async ({ page }) => {
  await prepareMap(page);
  await openMap(page, '/map?mode=build&pubs=venue-1ufn31x,venue-1t8siin&sel=venue-xiesdn');
  const door = venue(page).locator('[data-plan-door]');
  await expect(door).toHaveText('Add to plan');
  await door.click();
  await expect(door).toHaveText('In plan');
  await expect.poll(() => new URL(page.url()).searchParams.get('pubs')).toBe('venue-1ufn31x,venue-1t8siin,venue-xiesdn');
  expect(new URL(page.url()).pathname).toBe('/map');
  await venue(page).getByRole('button', { name: 'Back to pubs in this view', exact: true }).click();
  await page.getByRole('button', { name: 'Edit stops', exact: true }).click();
  const names = planner(page).locator('.planColumnName');
  await expect(names).toHaveCount(3);
  const before = await names.allTextContents();
  await planner(page).getByRole('button', { name: `Remove ${before[1]}`, exact: true }).click();
  await expect(names).toHaveText([before[0]!, before[2]!]);
  await planner(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(names).toHaveText(before);
});
});

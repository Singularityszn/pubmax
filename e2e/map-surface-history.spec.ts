import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";

import {
  desktopPlannerDrawer,
  desktopVenueDrawer,
  expectSoleDesktopDrawer,
} from "./helpers/mapSurfaceDrawers";
import {
  expectMapToolbarReady,
  selectFirstToolbarVenue,
} from "./helpers/mapToolbar";
import { holdLondonAfternoon } from "./helpers/themeClock";
import { expectMobileMapShellReady } from "./helpers/mobileMapShell";

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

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

  test("venue to planner leaves exactly one desktop drawer", async ({ page }) => {
    test.setTimeout(180_000);
    await prepareMap(page);
    // Golden Lion (Soho) is in the core slim shard; deep-link the drawer under
    // test so toolbar timing does not gate the planner transition under test.
    await openMap(page, "/map?q=Soho&sel=venue-15i2wst");
    await expectSoleDrawer(page, "venue");

    // The desktop venue drawer is modal (map-accessibility.spec.ts pins
    // aria-modal and its focus trap), so the map stage and its toolbar are
    // inert while it is open. A drinker closes the venue, then plans; the
    // deep-linked `sel=` must not reopen it over the planner.
    // The restored drawer is already hydrated. Close it once, then wait for
    // its result. An outer retry deadline can reject a successful slow click.
    const closeVenue = venue(page).getByRole("button", { name: /Close/ });
    await closeVenue.click();
    await expect(page.locator("#main")).not.toHaveClass(/detail-open/, { timeout: 60_000 });

    // Plan a pub crawl is a toggle that relabels itself "Close plan" once the
    // planner opens, so a retry may tap it only while the planner is still
    // closed. The sole-drawer wait below owns the drawers settling, which a
    // loaded runner can stretch past one try.
    const planOuting = page.locator(".mapToolbar").getByRole("button", { name: "Plan a pub crawl" });
    await expect(async () => {
      if ((await planner(page).getAttribute("aria-hidden")) !== "false") {
        await planOuting.click();
      }
      await expect(planner(page)).toHaveAttribute("aria-hidden", "false", { timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    await expectSoleDrawer(page, "planner");
  });

  test("planner to venue leaves exactly one desktop drawer", async ({ page }) => {
    await prepareMap(page);
    await openMap(page);
    await page
      .locator(".mapToolbar")
      .getByRole("button", { name: "Plan a pub crawl" })
      .click();
    await expectSoleDrawer(page, "planner");

    await selectFirstToolbarVenue(page, "Soho");

    await expectSoleDrawer(page, "venue");
  });

  for (const exit of ["toggle", "map", "home", "escape"] as const) {
    for (const populated of [false, true]) {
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
  }

  for (const viewport of [{ width: 768, height: 1024 }, PHONE]) {
    for (const steps of [2, 12]) {
      test(`${viewport.width}: planner ${steps === 2 ? "fling" : "drag"} stays closed through reload`, async ({ page }) => {
        await prepareMap(page, viewport);
        await openMap(page, "/map?mode=build&plan=1&style=heritage");
        const phone = viewport.width === PHONE.width;
        const sheet = phone ? page.locator('.mobileSheetPortal[data-sheet-kind="planner"]') : planner(page);
        const handle = sheet.locator(phone ? ".mobileSharedSheetHeader" : ".plannerSheetHead");
        await expect(sheet).toBeVisible();
        const box = await handle.boundingBox();
        if (!box) throw new Error("The planner has no drag handle.");
        const x = box.x + 18;
        await page.mouse.move(x, box.y + box.height - 10);
        await page.mouse.down();
        await page.mouse.move(x, viewport.height - 8, { steps });
        await page.mouse.up();
        if (phone) await expect(sheet).toHaveCount(0);
        else await expect(sheet).toHaveAttribute("aria-hidden", "true");
        await expect.poll(() => new URL(page.url()).searchParams.has("plan")).toBe(false);
        await page.reload({ waitUntil: "domcontentloaded" });
        if (phone) {
          await expectMobileMapShellReady(page, 60_000);
          await expect(page.locator('.mobileSheetPortal[data-sheet-kind="planner"]')).toHaveCount(0);
        } else {
          await expectMapToolbarReady(page);
          await expect(planner(page)).toHaveAttribute("aria-hidden", "true");
        }
      });
    }
  }

  test("a venue replacing a populated planner shares and reloads with the planner closed", async ({ page }) => {
    await prepareMap(page);
    await openMap(page, "/map?mode=build&plan=1&style=heritage&pubs=venue-1ufn31x,venue-1t8siin");
    await expectSoleDrawer(page, "planner");
    await planner(page).locator(".routeList > li").first().getByRole("button").first().click();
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

    await page.locator(".mapToolbar").getByRole("button", { name: "Plan a pub crawl" }).click();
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

  test("clearing a restored query after closing its Venue does not reopen it", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await prepareMap(page);
    // First visit loads the core slim shard only. The French House is unique
    // in that shard, so ?q= restore can select it without waiting for later
    // spatial rings. `sel=` pins that same pub on slow runners where the
    // one-shot restore loses to the readiness ceiling; the regression under
    // test is clearing ?q= after Close, not how the sheet first opened.
    await openMap(page, "/map?q=The+French+House&sel=venue-1kpe609");

    const toolbar = page.locator(".mapToolbar");
    const search = toolbar.getByRole("combobox", { name: "Search pubs" });
    await expect(search).toHaveValue("The French House");
    await expectSoleDrawer(page, "venue", 120_000);

    const closeVenue = venue(page).getByRole("button", { name: /Close/ });
    await expect(async () => {
      await closeVenue.click();
      await expect(page.locator("#main")).not.toHaveClass(/detail-open/, { timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    // Old restore replayed after Close while ?q= still matched one pub, which
    // put detail-open back on #main. That class makes the toolbar ignore
    // pointer events, so Clear search never received the click. Wait past the
    // restore timeout (0ms) and the typed-search debounce (320ms), then require
    // the overlay gone before clearing.
    await expect(page.locator("#main")).not.toHaveClass(/detail-open/, {
      timeout: 60_000,
    });
    await expect(venue(page)).toHaveAttribute("aria-hidden", "true", {
      timeout: 60_000,
    });

    const searchCell = toolbar.locator(".mapToolbarSearch");
    const clearSearch = searchCell.getByRole("button", { name: "Clear search" });
    await expect(clearSearch).toBeEnabled();
    await expect(async () => {
      const reachable = await clearSearch.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return top === element || element.contains(top);
      });
      expect(reachable).toBe(true);
    }).toPass({ timeout: 30_000 });
    await expect(async () => {
      await clearSearch.click();
      await expect(search).toHaveValue("", { timeout: 2_000 });
    }).toPass({ timeout: 60_000 });

    await expect(venue(page)).toHaveAttribute("aria-hidden", "true", {
      timeout: 60_000,
    });
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const params = new URL(window.location.href).searchParams;
            return { query: params.get("q"), selectedVenueId: params.get("sel") };
          }),
        { timeout: 60_000 },
      )
      .toEqual({ query: null, selectedVenueId: null });
  });

  for (const parent of ["map", "planner"] as const) {
    test(`a primary tab leaves a ${parent} venue with one Map entry in history`, async ({ page, request }) => {
      await prepareMap(page, PHONE);
      await installDeterministicMapBasemap(page);
      expect((await request.get("/plan")).ok()).toBe(true);
      await page.goto("/about");
      await page.goto(parent === "planner"
        ? "/map?mode=build&plan=1&pubs=venue-1ufn31x,venue-1t8siin"
        : "/map?sel=venue-1kpe609");
      await expectMobileMapShellReady(page, 60_000);
      if (parent === "planner") {
        const plannerSheet = page.locator('.mobileSheetPortal[data-sheet-kind="planner"]');
        await expect(plannerSheet).toBeVisible();
        await plannerSheet.locator(".routeList > li").first().getByRole("button").first().click();
      }
      const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
      await expect(sheet).toBeVisible();
      const tonight = page.locator(".mobileTabBar").getByRole("link", { name: "Tonight", exact: true });
      await tonight.click();
      await expect(page).toHaveURL(/\/tonight(?:\?|$)/);
      await expect(page.locator(".mobileTabBar").getByRole("link", { name: "Tonight", exact: true })).toHaveAttribute("aria-current", "page");
      await page.goBack();
      await expect(page).toHaveURL(/\/map(?:\?|$)/);
      await expect(page.locator(".mobileSheetPortal")).toHaveCount(0);
      expect(new URL(page.url()).searchParams.has("sel")).toBe(false);
      expect(new URL(page.url()).searchParams.has("plan")).toBe(false);
      await page.goBack();
      await expect(page).toHaveURL(/\/about(?:\?|$)/);
      await page.goForward();
      await expect(page).toHaveURL(/\/map(?:\?|$)/);
      await expectMobileMapShellReady(page, 60_000);
      await expect(page.locator(".mobileSheetPortal")).toHaveCount(0);
      await page.goForward();
      await expect(page).toHaveURL(/\/tonight(?:\?|$)/);
    });
  }

  test("rapid primary-tab choices keep the latest destination and its history", async ({ page }) => {
    await prepareMap(page, PHONE);
    await installDeterministicMapBasemap(page);
    await page.goto("/about");
    await openMap(page, "/map?sel=venue-1kpe609");
    await expect(page.locator('.mobileSheetPortal[data-sheet-kind="venue"]')).toBeVisible();
    // Both clicks precede popstate, so the second tab replaces the pending destination.
    await page.locator(".mobileTabBar").evaluate(bar => {
      (bar.querySelector('a[href="/tonight"]') as HTMLElement).click();
      (bar.querySelector('a[href="/social"]') as HTMLElement).click();
    });
    await expect(page).toHaveURL(/\/social(?:\?|$)/);
    await page.goBack();
    await expect(page).toHaveURL(/\/map(?:\?|$)/);
    await expectMobileMapShellReady(page);
    await expect(page.locator(".mobileSheetPortal")).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(/\/about(?:\?|$)/);
    await page.goForward();
    await expect(page).toHaveURL(/\/map(?:\?|$)/);
    await page.goForward();
    await expect(page).toHaveURL(/\/social(?:\?|$)/);
  });

  for (const query of ["log=1&max=0", "contribute=price&max=0", "landmark=big-ben"]) {
    test(`a root-map tab exit keeps a dismissed ${query} closed on return`, async ({ page }, info) => {
      await prepareMap(page, PHONE);
      await holdLondonAfternoon(page);
      await installDeterministicMapBasemap(page);
      await openMap(page, `/map?${query}`);
      await expect(page.locator(".mobileSheetPortal")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator(".mobileSheetPortal")).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => window.history.state?.pubmaxMapSurface?.aboveRoot)).toBe(0);
      await page.screenshot({ path: info.outputPath("root-before-tab.png") });
      await page.locator(".mobileTabBar").getByRole("link", { name: "Tonight", exact: true }).click();
      await expect(page).toHaveURL(/\/tonight(?:\?|$)/);
      await page.goBack();
      await expectMobileMapShellReady(page);
      await expect(page.locator(".mobileSheetPortal")).toHaveCount(0);
      await expect(page.getByRole("form", { name: "Pint Drop composer" })).toHaveCount(0);
      const params = new URL(page.url()).searchParams;
      for (const key of ["log", "contribute", "landmark", "sel"]) expect(params.has(key)).toBe(false);
      await page.screenshot({ path: info.outputPath("root-after-return.png") });
    });
  }

  test("a bare phone map does not reopen the last inspected pub", async ({ page }) => {
    await prepareMap(page, PHONE);
    const selectedId = "venue-1kpe609";
    const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
    await openMap(page, `/map?sel=${selectedId}`);
    await expect(sheet).toBeVisible();
    await expect.poll(() => page.evaluate(() => {
      const held = localStorage.getItem("pubmaxx.mobile-map-session.v1");
      return held ? JSON.parse(held).selectedVenueId : null;
    })).toBe(selectedId);
    await page.goto("/today");
    await openMap(page);
    await expect(sheet).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get("sel")).toBeNull();
    await openMap(page, `/map?sel=${selectedId}`);
    await expect(sheet).toBeVisible();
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
      await expect(planner(page).locator(".routeList > li")).toHaveCount(5, {
        timeout: 2_000,
      });
    }).toPass({ timeout: 60_000 });
  });

  test("immediate Back after venue to planner transition keeps correct surface with real predecessor", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await prepareMap(page);
    await page.goto("/tonight", { waitUntil: "domcontentloaded" });
    await openMap(page, "/map?history-race=1");
    await selectFirstToolbarVenue(page, "The French House");
    await expectSoleDrawer(page, "venue");
    await expect(page).toHaveURL(/\/map\?.*sel=/);

    // Click and Back have to share one turn. A Playwright click waits for
    // actionability, so it cannot race the history pop the way this case does.
    await page
      .locator(".mapToolbar")
      .getByRole("button", { name: "Plan a pub crawl" })
      .evaluate((button) => {
        (button as HTMLElement).click();
        window.history.back();
      });

    await expectSoleDrawer(page, "venue");
    await expect(page).toHaveURL(/\/map\?.*sel=/);
  });

  test("Escape restores populated planner from venue", async ({ page }) => {
    await prepareMap(page);
    const stopIds = [
      "venue-1ufn31x",
      "venue-1t8siin",
      "venue-xiesdn",
      "venue-phqazo",
      "venue-15i2wst",
    ];
    await openMap(page, `/map?mode=build&plan=1&q=Soho&pubs=${stopIds.join(",")}`);
    await expectSoleDrawer(page, "planner");
    const heldStops = planner(page).locator(".routeList > li");
    await expect(heldStops).toHaveCount(stopIds.length);
    const stopOpen = heldStops.first().getByRole("button").first();
    await stopOpen.click({ noWaitAfter: true });
    await expectSoleDrawer(page, "venue");

    await page.keyboard.press("Escape");

    await expectSoleDrawer(page, "planner");
    await expect(planner(page).locator("#railSearchInput")).toHaveValue("Soho");
    await expect(heldStops).toHaveCount(stopIds.length);
    await heldStops.first().getByRole("button").first().click({ noWaitAfter: true });
    await expectSoleDrawer(page, "venue");
  });

  test("the visible venue sheet handle supports both a tap and a drag", async ({ page }) => {
    await prepareMap(page, PHONE);
    await openMap(page, "/map?sel=venue-xjf3n0");
    const sheet = page.locator(".mobileSharedSheet");
    const expand = sheet.getByRole("button", { name: "Expand sheet" });
    const collapse = sheet.getByRole("button", { name: "Collapse sheet" });
    await expand.click();
    await collapse.click();
    await expect(sheet).toHaveAttribute("data-sheet-motion", "idle");
    const grip = await sheet.locator(".mobileSharedSheetGrab").boundingBox();
    if (!grip) throw new Error("Venue sheet grab handle is missing");
    const x = grip.x + grip.width / 2;
    const y = grip.y + grip.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 180, { steps: 8 });
    await expect(sheet).toHaveAttribute("data-sheet-motion", "dragging");
    await page.mouse.up();
    await expect(collapse).toBeVisible();
    await expect(sheet).toHaveAttribute("data-sheet-motion", "idle");
  });

  test("phone fling-dismiss leaves venue sheet for Map", async ({ page }) => {
    await prepareMap(page, PHONE);
    await openMap(page, "/map?sel=venue-xjf3n0");

    const portal = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
    await expect(portal).toBeVisible({ timeout: 20_000 });
    const sheet = portal.locator(".mobileSharedSheet");
    const dragTarget = portal.locator(".mobileSharedSheetHeader");
    const [headerBox, sheetBox] = await Promise.all([
      dragTarget.boundingBox(),
      sheet.boundingBox(),
    ]);
    expect(headerBox).not.toBeNull();
    expect(sheetBox).not.toBeNull();
    if (!headerBox || !sheetBox) throw new Error("phone sheet has no rendered box");
    const x = headerBox.x + 18;
    const y = headerBox.y + headerBox.height - 10;
    const dismissDistance = sheetBox.height - PHONE.height * 0.11 + 24;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(
      x,
      Math.min(PHONE.height - 8, y + dismissDistance),
      { steps: 2 },
    );
    // Mobile venue sheets expose drag through `sheet-dragging`; data-sheet-motion
    // can lag a frame on slow runners while the class is already live.
    await expect(async () => {
      await expect(sheet).toHaveClass(/sheet-dragging/);
    }).toPass({ timeout: 5_000 });
    await page.mouse.up();

    await expect(portal).toHaveCount(0, { timeout: 20_000 });
    await expect(page).toHaveURL(/\/map(?:\?.*)?$/);
  });

  test("captures light and dark proof at required viewports", async ({ page }, testInfo: TestInfo) => {
    test.setTimeout(180_000);
    for (const theme of ["light", "dark"] as const) {
      await prepareMap(page, PHONE);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await openMap(page, `/map?sel=venue-xjf3n0&history-proof=${theme}-390`);
      await expect(
        page
          .locator('.mobileSheetPortal[data-sheet-kind="venue"]')
          .getByRole("heading", { name: "Arnos Arms", level: 3 }),
      ).toBeVisible({ timeout: 30_000 });
      await expect(
        page.locator('.mobileSheetPortal[data-sheet-kind="venue"] .mobileSharedSheet'),
      ).toHaveAttribute("data-sheet-motion", "idle", { timeout: 30_000 });
      await page.screenshot({
        path: testInfo.outputPath(`history-owner-390-${theme}-firefox.png`),
        animations: "disabled",
      });

      await page.setViewportSize(DESKTOP);
      await openMap(page, `/map?history-proof=${theme}-1440`);
      await page
        .locator(".mapToolbar")
        .getByRole("button", { name: "Plan a pub crawl" })
        .click();
      await expectSoleDrawer(page, "planner");
      await expect(
        planner(page).getByText("Victorian Soho", { exact: true }),
      ).toBeVisible({ timeout: 30_000 });
      await page.screenshot({
        path: testInfo.outputPath(`history-owner-1440-${theme}-firefox.png`),
        animations: "disabled",
      });
    }
  });
});


test.describe("map surface lanes preserve existing journeys", () => {
  test.use({ serviceWorkers: "block" });

// The desktop list stays mounted while the venue occupies its column.
for (const theme of ['light', 'dark']) {
  test(`1440 ${theme}: split list returns after venue selection and Home`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript((choice) => {
      localStorage.setItem('pubmax-theme', choice);
      localStorage.setItem('pubmax-tour-v1-done', '1');
      localStorage.setItem('pubmax_onboarding_dismissed', '1');
      localStorage.setItem('pubmax:map-first-visit-arrival:v1', 'dismissed');
      sessionStorage.setItem('pubmax_onboarding_dismissed', '1');
      sessionStorage.setItem('pubmax:citySuggestDismiss:v1', '1');
    }, theme);
    await installDeterministicMapBasemap(page);
    await page.goto('/map?list=1');
    await expectMapToolbarReady(page);
    const list = page.locator('.mapSplitList');
    await expect(list).toBeVisible();
    const rows = list.locator('.mapSplitListRow');
    await expect(rows.first()).toBeVisible();
    // The first rows are the opening shard alone. The rest of the view streams
    // in after the pins paint and replaces them, so read a row only once the
    // list says its rows are the settled view.
    await expect(list).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
    await page.screenshot({ path: info.outputPath('split-before-selection.png') });
    await list.hover();
    const { name: first, id: firstId } = await rows.first().evaluate((row) => ({
      name: row.querySelector<HTMLElement>('.mapSplitListRowName')!.innerText,
      id: row.getAttribute('data-venue-id')!,
    }));
    await list.locator(`.mapSplitListRow[data-venue-id=${JSON.stringify(firstId)}]`).click();
    await expectSoleDesktopDrawer(page, 'venue');
    await expect(desktopVenueDrawer(page).getByRole('heading', { name: first, exact: true })).toBeVisible();
    await expect(list).toBeHidden();
    // The venue drawer can still be travelling when its heading first reads,
    // and a tap that lands while its way out is inert is dropped without a
    // sign. Re-select the venue if the drawer closed, then tap until Home
    // actually takes the surface down.
    const selectRow = () => list.locator(`.mapSplitListRow[data-venue-id=${JSON.stringify(firstId)}]`).click();
    await expect(async () => {
      if (await desktopVenueDrawer(page).getAttribute('aria-hidden') !== 'false') {
        await selectRow();
      }
      await desktopVenueDrawer(page).locator('.surfaceNavHome').click({ timeout: 5_000 });
      await expect(page.locator('.mapDrawer.springDrawer.open')).toHaveCount(0, { timeout: 5_000 });
    }).toPass({ timeout: 30_000 });
    await expect(list).toBeVisible();
  });
}

test('planner route reversal survives venue inspection and Back', async ({ page }, info) => {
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
  const stops = planner.locator('.routeList > li');
  await expect(stops).toHaveCount(5);
  const names = planner.locator('.routeList > li > button strong');
  const initial = await names.allTextContents();
  await planner.getByRole('button', { name: 'Reverse route', exact: true }).click();
  await expect(names).toHaveText([...initial].reverse());
  const reversed = [...initial].reverse();
  await stops.first().getByRole('button').first().click();
  await expectSoleDesktopDrawer(page, 'venue');
  await page.keyboard.press('Escape');
  await expectSoleDesktopDrawer(page, 'planner');
  await expect(stops).toHaveCount(5);
  await expect(names).toHaveText(reversed);
  await page.screenshot({ path: info.outputPath('reordered-planner-restored.png') });
});

test('768: a venue drawer replaces the planner without a split list', async ({ page }, info) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    localStorage.setItem('pubmax-theme', 'light');
    localStorage.setItem('pubmax-tour-v1-done', '1');
    localStorage.setItem('pubmax:map-first-visit-arrival:v1', 'dismissed');
    sessionStorage.setItem('pubmax_onboarding_dismissed', '1');
  });
  await installDeterministicMapBasemap(page);
  await page.goto('/map?mode=build&plan=1&q=Soho&pubs=venue-1ufn31x,venue-1t8siin,venue-xiesdn');
  await expectSoleDesktopDrawer(page, 'planner');
  await expect(page.locator('.mapSplitList')).toHaveCount(0);
  await desktopPlannerDrawer(page).locator('.routeList > li').first().getByRole('button').first().click();
  await expectSoleDesktopDrawer(page, 'venue');
  await expect(page.locator('.mapSplitList')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('tablet-sole-venue.png') });
});

for (const width of [390, 1440]) {
  test(`${width}: a nearby pub replaces its landmark and Back restores the landmark`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      localStorage.setItem('pubmax-theme', 'light');
      localStorage.setItem('pubmax-tour-v1-done', '1');
      localStorage.setItem('pubmax:map-first-visit-arrival:v1', 'dismissed');
      sessionStorage.setItem('pubmax_onboarding_dismissed', '1');
    });
    await installDeterministicMapBasemap(page);
    await page.goto('/map?landmark=big-ben');
    await expect(page.getByRole('heading', { name: 'Big Ben', exact: true })).toBeVisible();
    const nearby = page.locator('.landmarkStoryPubs button').first();
    await expect(nearby).toBeVisible();
    await nearby.click();
    if (width === 390) {
      await expect(page.locator('.mobileSheetPortal')).toHaveCount(1);
      await expect(page.locator('.mobileSheetPortal')).toHaveAttribute('data-sheet-kind', 'venue');
    } else {
      await expectSoleDesktopDrawer(page, 'venue');
    }
    await expect(page.getByRole('heading', { name: 'Big Ben', exact: true })).toBeHidden();
    await page.screenshot({ path: info.outputPath('landmark-to-venue.png') });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { name: 'Big Ben', exact: true })).toBeVisible();
    await expect(page.locator('.landmarkStoryPubs button').first()).toBeVisible();
    await page.screenshot({ path: info.outputPath('landmark-restored.png') });
  });
}

});

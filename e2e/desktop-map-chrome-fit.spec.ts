import { expect, test, type Locator, type Page } from "@playwright/test";

import { expectLayoutSettled } from "./helpers/layoutSettled";
import { readCamera } from "./helpers/mapCameraProbe";
import { expectSoleDesktopDrawer } from "./helpers/mapSurfaceDrawers";
import { storeThemeChoice } from "./helpers/themeClock";

const DESKTOP = { width: 1440, height: 900 };
const EDGE_GUTTER = 16;
const SUBPIXEL_TOLERANCE = 0.5;
const CAPTURE_DRAWER_EXCHANGE =
  process.env.PUBMAX_CAPTURE_DESKTOP_EXCHANGE === "1";

test.use({ storageState: { cookies: [], origins: [] } });

async function renderedBox(locator: Locator, label: string) {
  const box = await locator.boundingBox();
  expect(box, `${label} has a rendered box`).not.toBeNull();
  if (!box) throw new Error(`${label} has no rendered box`);
  return box;
}

/** The map lane stays beside the column showing either the list or a pub. */
async function mapLaneLeft(page: Page): Promise<number> {
  const stage = page.locator(".mapStage");
  await expect(stage).toBeVisible({ timeout: 20_000 });
  return (await renderedBox(stage, "map stage")).x;
}

async function prepareDesktopMap(page: Page, width = DESKTOP.width) {
  await page.setViewportSize({ width, height: DESKTOP.height });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem(
      "pubmaxx:analytics-consent:v1",
      "denied",
    );
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax:citySuggestDismiss:v1", "1");
    // A first London visit opens the Fair Pint card, which hides the toolbar's
    // Plan door (components/map/fairpint/fairPint.css). These journeys are a
    // returning visitor's.
    window.localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
  });
}

async function stubCityStatus(page: Page) {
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
}

for (const width of [1024, 1280, 1440, 1920]) for (const scale of [100, 150, 200]) {
  test(`${width}px picked walk keeps the camera control clear of area news at ${scale}% text`, async ({ page }, testInfo) => {
    await prepareDesktopMap(page, width);
    await storeThemeChoice(page, "light");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await stubCityStatus(page);
    await page.route("**/api/area-news?**", (route) => route.fulfill({ status: 503, json: { status: "unavailable" } }));
    await page.goto("/map?mode=build&pubs=venue-7tarkc,venue-122cuu1,venue-s2ppfm");
    await page.addStyleTag({ content: `html { font-size: ${scale}% !important; }` });
    await expect.poll(() => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))).toBe(16 * scale / 100);
    await expect(page.locator(".mapCanvasWrap")).toHaveAttribute("data-route-stops", "3", { timeout: 60_000 });
    await expect(page.locator(".mapCanvasWrap canvas")).toBeVisible();
    await expect(page.locator(".mapLoading")).toHaveCount(0, { timeout: 45_000 });
    const camera = page.getByRole("button", { name: "Show whole walk", exact: true });
    const news = page.getByRole("region", { name: "New round here" });
    await expect(camera).toBeVisible();
    await expect(news).toBeVisible();
    for (const plannerOpen of [false, true]) {
      if (plannerOpen) {
        await page.locator(".mapToolbar").getByRole("button", { name: "Plan a pub crawl" }).click();
        await expect(page.locator(".appShell")).toHaveClass(/planning-open/);
        await expect(page.locator(".mapDrawer.left.open")).toHaveCSS("will-change", "auto");
      }
      await expect(camera).toBeVisible();
      // Zoom moves one frame after the walk button changes height.
      await expect(async () => {
        const cameraBox = (await camera.boundingBox())!;
        expect(cameraBox.x).toBeGreaterThanOrEqual(0);
        expect(cameraBox.x + cameraBox.width).toBeLessThanOrEqual(width);
        for (const obstacle of [news, page.locator(".mapDrawer.left.open"), page.getByRole("button", { name: "Zoom in" }), page.getByRole("button", { name: "Zoom out" })]) {
          if (!(await obstacle.isVisible())) continue;
          const box = (await obstacle.boundingBox())!;
          expect(cameraBox.x < box.x + box.width && box.x < cameraBox.x + cameraBox.width &&
            cameraBox.y < box.y + box.height && box.y < cameraBox.y + cameraBox.height).toBe(false);
        }
      }).toPass();
      await expect.poll(() => camera.evaluate((button) => {
        const box = button.getBoundingClientRect();
        return [[0.5, 0.5], [0.5, 0.1], [0.5, 0.9], [0.1, 0.5], [0.9, 0.5]].flatMap(([x, y]) => {
          const hit = document.elementFromPoint(box.left + box.width * x, box.top + box.height * y);
          return hit && !button.contains(hit) ? [hit.outerHTML.slice(0, 200)] : [];
        });
      })).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath(`picked-walk-${plannerOpen ? "open" : "closed"}.png`) });
      if (width === 1440 && scale === 100 && !plannerOpen) {
        await expect.poll(async () => (await readCamera(page)).moving).toBe(false);
        const before = (await readCamera(page)).center;
        await page.mouse.move(846, 220);
        await page.mouse.down();
        await page.mouse.move(906, 250, { steps: 8 });
        await page.mouse.up();
        await expect.poll(async () => (await readCamera(page)).center).not.toEqual(before);
      }
      await camera.click();
    }
  });
}

async function toolbarPubOption(page: Page, query: string, name: string | RegExp) {
  const search = page
    .locator(".mapToolbar")
    .getByRole("combobox", { name: "Search pubs" });
  await search.fill(query);
  const option = page.getByRole("option", { name }).first();
  await expect(option).toBeVisible({ timeout: 20_000 });
  return option;
}

async function selectToolbarPub(page: Page, query: string, name: string | RegExp) {
  const option = await toolbarPubOption(page, query, name);
  await option.click();
}

async function indexedToolbarPubOption(
  page: Page,
  query: string,
  index: number,
) {
  const search = page
    .locator(".mapToolbar")
    .getByRole("combobox", { name: "Search pubs" });
  // Exact, because a role name matches by substring: "Venues across city
  // maps" leads the list, and its first "Soho" row is a Birmingham tavern
  // that opens another city's map.
  const option = page
    .getByRole("group", { name: "Venues", exact: true })
    .getByRole("option")
    .nth(index);
  await expect(async () => {
    await search.click();
    await search.fill(query);
    await expect(option).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  return option;
}

async function captureDrawerExchange(page: Page, name: string) {
  if (!CAPTURE_DRAWER_EXCHANGE) return;
  await page.screenshot({
    path: `artifacts/evidence/desktop-rail-and-banners/drawer-exchange-${name}-firefox-1440.png`,
    animations: "allow",
  });
}

/** One frame of the planner-to-venue exchange, read in a single task so the
 *  planner's place and the venue's paint belong to the same frame. The venue
 *  is hit-tested rather than measured, because a layout box ignores clipping
 *  and the question is what a reader can see. */
async function exchangeFrame(page: Page, laneLeft: number) {
  return page.evaluate((lane) => {
    const planner = document.querySelector<HTMLElement>(".mapDrawer.left.springDrawer");
    const venue = document.querySelector<HTMLElement>(".mapDrawer.right.springDrawer");
    const toolbar = document.querySelector<HTMLElement>(".mapToolbar");
    if (!planner || !venue || !toolbar) throw new Error("desktop drawers or toolbar are missing");
    const { x: plannerX, width: plannerWidth } = planner.getBoundingClientRect();
    const toolbarX = toolbar.getBoundingClientRect().x;
    const box = venue.getBoundingClientRect();
    let venuePaintedInLane = 0;
    for (let x = lane + 1; x < Math.min(box.right, lane + 400); x += 8) {
      for (let y = box.top + 40; y < box.bottom - 10; y += 60) {
        const hit = document.elementFromPoint(x, y);
        if (hit && venue.contains(hit)) venuePaintedInLane += 1;
      }
    }
    return { plannerX, plannerWidth, toolbarX, venuePaintedInLane };
  }, laneLeft);
}

async function firstDrawerOwnershipCommit(trigger: Locator) {
  return trigger.evaluate((button) => {
    const planner = document.querySelector<HTMLElement>(
      ".mapDrawer.left.springDrawer",
    );
    const venue = document.querySelector<HTMLElement>(
      ".mapDrawer.right.springDrawer",
    );
    if (!planner || !venue) throw new Error("desktop drawers are missing");

    return new Promise<{
      plannerHidden: string | null;
      venueHidden: string | null;
    }>((resolve) => {
      const observer = new MutationObserver(() => {
        observer.disconnect();
        resolve({
          plannerHidden: planner.getAttribute("aria-hidden"),
          venueHidden: venue.getAttribute("aria-hidden"),
        });
      });
      for (const drawer of [planner, venue]) {
        observer.observe(drawer, {
          attributes: true,
          attributeFilter: ["aria-hidden"],
        });
      }
      (button as HTMLElement).click();
    });
  });
}

test("1440px planner hands ownership to venue and Back restores composed state", async ({
  page,
}) => {
  // The venue list may take up to 90 s to finish counting on a slow runner,
  // so the budget leaves room for that wait plus every step after it.
  test.setTimeout(210_000);
  await prepareDesktopMap(page);
  await stubCityStatus(page);

  // From 1024px the venue list is the column beside the map, so it needs no
  // `?list=1` to be open (components/map/MapSplitList.tsx).
  const response = await page.goto("/map?desktop-drawer-exchange=1440", {
    waitUntil: "domcontentloaded",
  });
  expect(response?.status()).toBe(200);

  const toolbar = page.locator(".mapToolbar");
  await expect(toolbar).toBeVisible({ timeout: 20_000 });
  const retargetVenue = page
    .locator(".mapSplitListRow")
    .filter({ hasNotText: "Three Sheets Soho" })
    .first();
  // The list says "Counting them up…" until its rows have loaded, and a slow
  // runner can spend longer than the row wait below on that read alone.
  // The page's opening head has a count line of its own, hidden once the list is up.
  const count = page.locator(".mapSplitList .mapSplitListCount");
  await expect(count).toBeVisible();
  await expect(count).not.toHaveText(
    "Counting them up…",
    { timeout: 90_000 },
  );
  await expect(retargetVenue).toHaveCount(1, { timeout: 20_000 });
  const retargetVenueName = (await retargetVenue.locator(".mapSplitListRowName").innerText()).trim();
  await toolbar
    .getByRole("button", { name: "Plan a pub crawl" })
    .evaluate((button) => (button as HTMLElement).click());

  const planner = page.locator(".mapDrawer.left.springDrawer");
  const venue = page.locator(".mapDrawer.right.springDrawer");
  const mapStage = page.locator(".mapStage");
  await expect(planner).toHaveAttribute("aria-hidden", "false");
  await expect(planner.locator("#railSearchInput")).toBeVisible();
  await expect(planner.locator(".controlRail")).toHaveCount(1);
  await expect(planner.getByRole("group", { name: "Crawl mode" })).toBeVisible();
  // The planner opens at the list's right edge, never over the list.
  const laneLeft = await mapLaneLeft(page);
  await expect
    .poll(async () => (await renderedBox(planner, "planner rail")).x)
    .toBeCloseTo(laneLeft, 0);

  const mapBefore = await renderedBox(mapStage, "map stage before exchange");

  const firstVenueOption = await indexedToolbarPubOption(page, "Soho", 0);
  const toolbarBeforeOwnershipChange = await renderedBox(
    toolbar,
    "toolbar before ownership change",
  );
  await captureDrawerExchange(page, "planner-open");
  // The venue is chosen with a REAL pointer tap, so Playwright checks that a
  // reader can hit the option. The toolbar is read in the page on either side
  // of React's handler: a capture listener on window before the tap, a bubble
  // listener after it.
  await page.evaluate(() => {
    const toolbarX = () => {
      const toolbar = document.querySelector<HTMLElement>(".mapToolbar");
      if (!toolbar) throw new Error("desktop toolbar is missing");
      return toolbar.getBoundingClientRect().x;
    };
    const holder = window as unknown as {
      __ownershipChange?: Promise<{ before: number; after: number }>;
    };
    holder.__ownershipChange = new Promise((resolve) => {
      let before = 0;
      window.addEventListener("click", () => (before = toolbarX()), {
        capture: true,
        once: true,
      });
      window.addEventListener(
        "click",
        () => resolve({ before, after: toolbarX() }),
        { once: true },
      );
    });
  });
  await firstVenueOption.click();
  const ownershipChange = await page.evaluate(() => {
    const holder = window as unknown as {
      __ownershipChange?: Promise<{ before: number; after: number }>;
    };
    if (!holder.__ownershipChange) throw new Error("tap probe was not armed");
    return holder.__ownershipChange;
  });
  expect(
    Math.abs(ownershipChange.after - ownershipChange.before),
  ).toBeLessThan(16);

  // Capture a planner exit frame when available. The pub stays in the list column.
  let caughtMidExchange = false;
  let midFrame = null as Awaited<ReturnType<typeof exchangeFrame>> | null;
  try {
    await expect
      .poll(
        async () => {
          const frame = await exchangeFrame(page, laneLeft);
          const crossing =
            frame.plannerX < laneLeft - 1 &&
            frame.plannerX > laneLeft - frame.plannerWidth * 0.8;
          if (crossing) midFrame = frame;
          return crossing;
        },
        {
          intervals: [8, 8, 8, 8, 16, 16, 32],
          timeout: 8_000,
        },
      )
      .toBe(true);
    caughtMidExchange = true;
  } catch {
    caughtMidExchange = false;
  }
  if (caughtMidExchange && midFrame) {
    expect(midFrame.plannerX).toBeLessThan(laneLeft);
    expect(midFrame.plannerX).toBeGreaterThan(laneLeft - midFrame.plannerWidth * 0.8);
    // The pub stays in the list column: no pixel of it is painted on the map.
    expect(midFrame.venuePaintedInLane).toBe(0);
    await captureDrawerExchange(page, "mid-exchange");
  }

  await expect(planner).toHaveAttribute("aria-hidden", "true");
  await expect(venue).toHaveAttribute("aria-hidden", "false");

  await venue.getByRole("button", { name: "Back to Plan a pub crawl" }).click();
  await expect(planner).toHaveAttribute("aria-hidden", "false");
  await expect(planner.locator("#railSearchInput")).toHaveValue("Soho");
  await (await indexedToolbarPubOption(page, "Soho", 0)).click();
  await expect(planner).toHaveAttribute("aria-hidden", "true");
  await expect(venue).toHaveAttribute("aria-hidden", "false");

  const venueBeforeRetarget = await renderedBox(
    venue,
    "venue before another pub is chosen",
  );
  await expect(page.locator(".mapSplitList")).toBeHidden();
  await expect(page.locator(".mapSplitList")).toHaveJSProperty("inert", true);
  await selectToolbarPub(page, retargetVenueName, retargetVenueName);
  await expect(venue.getByRole("heading", { name: retargetVenueName }).first()).toBeVisible();
  const venueAfterRetarget = await renderedBox(
    venue,
    "venue after mid-spring retarget",
  );
  expect(venueAfterRetarget.x).toBeLessThanOrEqual(
    venueBeforeRetarget.x + 10,
  );

  await expect
    .poll(() => page.locator(".mapDrawer.springDrawer.open").count(), {
      message: "one desktop drawer owns the surface after exchange",
    })
    .toBe(1);
  await expect(
    venue.getByRole("heading", { name: retargetVenueName }).first(),
  ).toBeVisible({ timeout: 20_000 });

  // The open state is measured at rest, once the venue spring and the
  // toolbar's shift have both settled.
  await expectLayoutSettled(venue);
  await expectLayoutSettled(toolbar);
  const [mapAfter, venueOpen, toolbarOpen] = await Promise.all([
    renderedBox(mapStage, "map stage after exchange"),
    renderedBox(venue, "open venue drawer"),
    renderedBox(toolbar, "toolbar beside venue"),
  ]);
  const listColumn = await renderedBox(page.locator(".mapSplitList"), "retained list column");
  expect(venueOpen.x).toBeCloseTo(listColumn.x, 1);
  expect(venueOpen.width).toBeCloseTo(listColumn.width, 1);
  expect(venueOpen.x + venueOpen.width).toBeLessThanOrEqual(mapAfter.x + 1);
  expect(toolbarOpen.x).toBeGreaterThanOrEqual(mapAfter.x + EDGE_GUTTER - SUBPIXEL_TOLERANCE);
  expect(toolbarOpen.x + toolbarOpen.width).toBeLessThanOrEqual(
    mapAfter.x + mapAfter.width - EDGE_GUTTER + SUBPIXEL_TOLERANCE,
  );
  expect(toolbarOpen.x).toBeLessThanOrEqual(toolbarBeforeOwnershipChange.x + SUBPIXEL_TOLERANCE);
  if (midFrame) {
    expect(midFrame.toolbarX).toBeLessThanOrEqual(toolbarBeforeOwnershipChange.x + SUBPIXEL_TOLERANCE);
    expect(midFrame.toolbarX).toBeGreaterThanOrEqual(toolbarOpen.x - SUBPIXEL_TOLERANCE);
  }
  expect(mapAfter).toEqual(mapBefore);
  await captureDrawerExchange(page, "venue-open");
  await expect(
    venue.getByRole("button", { name: "Back to Plan a pub crawl" }),
  ).toBeVisible();
  await expect(
    venue.getByRole("button", { name: "Close and return to the London map" }),
  ).toBeVisible();

  await venue
    .getByRole("button", { name: "Back to Plan a pub crawl" })
    .click();
  await expect(planner).toHaveAttribute("aria-hidden", "false");
  await expect(planner.locator("#railSearchInput")).toHaveValue(
    retargetVenueName,
  );
  await expect
    .poll(() => page.locator(".mapDrawer.springDrawer.open").count(), {
      message: "Back restores planner as sole desktop drawer",
    })
    .toBe(1);
  await expect
    .poll(async () => (await renderedBox(planner, "restored planner")).x)
    .toBeCloseTo(laneLeft, 0);
  await captureDrawerExchange(page, "back-restored-planner");
});

test("1440px Plan a pub crawl takes ownership from an open venue", async ({
  page,
}) => {
  // A cold map gives the toolbar and the pub option up to 20 s each below.
  test.setTimeout(90_000);
  await prepareDesktopMap(page);
  await stubCityStatus(page);

  const response = await page.goto("/map?desktop-drawer-owner=planner", {
    waitUntil: "domcontentloaded",
  });
  expect(response?.status()).toBe(200);

  const toolbar = page.locator(".mapToolbar");
  const venue = page.locator(".mapDrawer.right.springDrawer");
  await expect(toolbar).toBeVisible({ timeout: 20_000 });
  await selectToolbarPub(page, "The French House", /The French House/);
  await expect(venue).toHaveAttribute("aria-hidden", "false");

  // This branch owns only the captain's synchronous drawer decision. Selection
  // and surface history remain separate owners, and the later traversal race is
  // deliberately handed off in data/nomistakes-land-two-fixes. Capture the
  // first React commit so this regression cannot accidentally wait for, or
  // claim to reconcile, that deferred history work.
  const ownership = await firstDrawerOwnershipCommit(
    toolbar.getByRole("button", { name: "Plan a pub crawl" }),
  );
  expect(ownership).toEqual({
    plannerHidden: "false",
    venueHidden: "true",
  });
});

test("1440px loaded route opens its first venue without a deferred planner handoff", async ({
  page,
}) => {
  // The cold story load and lazy venue drawer share one test deadline.
  // CI exhausted 30 seconds, while its warm retry needed 23.9 seconds.
  // Use the existing desktop journey budget so each state wait can finish.
  test.setTimeout(90_000);
  await page.setViewportSize(DESKTOP);
  await page.addInitScript(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem(
      "pubmaxx:analytics-consent:v1",
      "denied",
    );
    window.sessionStorage.setItem("pubmax:citySuggestDismiss:v1", "1");
    // On a clean first map the First visit card owns the ask and the curated
    // story overlay stands down for it (lib/mapFirstVisitArrival.ts). This spec
    // loads a crawl from the story overlay, so the card is answered.
    window.localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
  });
  await stubCityStatus(page);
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

  const response = await page.goto("/map?desktop-loaded-route=1440", {
    waitUntil: "domcontentloaded",
  });
  expect(response?.status()).toBe(200);

  const onboarding = page.getByRole("dialog", { name: "Start with a story" });
  await expect(onboarding).toBeVisible({ timeout: 20_000 });

  await page.evaluate(() => {
    const plannerDrawer = document.querySelector(
      ".mapDrawer.left.springDrawer",
    );
    if (!plannerDrawer) throw new Error("planner drawer missing");
    const transitions: string[] = [];
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type !== "attributes") continue;
        transitions.push(record.oldValue ?? "missing");
      }
    }).observe(plannerDrawer, {
      attributes: true,
      attributeFilter: ["aria-hidden"],
      attributeOldValue: true,
    });
    Object.assign(window, {
      __pubmaxPlannerAriaHiddenTransitions: transitions,
    });
  });

  await onboarding
    .getByRole("button", {
      name: "Load the Victorian Soho crawl, 5 stops",
    })
    .click();

  await expectSoleDesktopDrawer(page, "venue");
  const plannerTransitions = await page.evaluate(
    () =>
      (
        window as typeof window & {
          __pubmaxPlannerAriaHiddenTransitions?: string[];
        }
      ).__pubmaxPlannerAriaHiddenTransitions ?? [],
  );
  expect(plannerTransitions).not.toContain("true");
});

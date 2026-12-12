import { expect, test, type Locator, type Page } from "@playwright/test";

import { PHONE_NAV_ITEMS } from "../components/nav/navigationModel";
import { PERFORMANCE_BUDGETS } from "../lib/performanceBudgets";
import { ACCOUNTS, installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { coveredControls } from "./helpers/screenRules";
import { expectStreamedPageSettled } from "./helpers/streamedPage";
import {
  expectMobileMapShellReady,
  mobileMapShellControl,
  openMobileMapLayers,
  routeTubeStatus,
} from "./helpers/mobileMapShell";

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 320, height: 568 },
] as const;

type Rect = {
  top: number;
  right: number;
  bottom: number;
  left: number;
  width: number;
  height: number;
};

const PIN_SLA_ENFORCED = process.env.PUBMAX_PIN_SLA_ENFORCE === "1";

/**
 * The enforced ceiling, read from the tracked file rather than typed here.
 *
 * It used to be a literal beside a figure recorded in perf/route-budgets.json,
 * which is two owners for one number: ratcheting the recorded target down did
 * nothing to what the spec actually enforced. Now there is one owner, and
 * scripts/check-budget-ratchet.mjs refuses a commit that takes it up.
 */
const PIN_READY_TARGET_MS =
  PERFORMANCE_BUDGETS.routes.find((route) => route.path === "/map")?.pinReady?.targetMs ?? 4_000;

test.use({
  serviceWorkers: PIN_SLA_ENFORCED ? "allow" : "block",
  launchOptions: {
    args: PIN_SLA_ENFORCED
      ? []
      : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
  video:
    process.env.PUBMAX_MOBILE_MAP_EVIDENCE === "1"
      ? { mode: "on", size: { width: 390, height: 844 } }
      : "off",
});

test.setTimeout(120_000);

test.beforeEach(async ({ page }) => {
  if (!PIN_SLA_ENFORCED) await installDeterministicMapBasemap(page);
});

test("cold /map/london paints tappable pins within the pin-ready SLA", async ({
  page,
}) => {
  test.info().annotations.push({ type: "basemap", description: PIN_SLA_ENFORCED ? "live" : "deterministic" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    // The first-visit arrival card is ANSWERED on purpose, for the same reason
    // consent is below: it is a full-width member of this very lane, and it
    // lifts the map-edge column, the plan pill and the OSM credit to their own
    // higher berths - the one state where the collisions these tests exist for
    // cannot happen.
    window.localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
  });

  const started = Date.now();
  const response = await page.goto("/map/london");
  expect(response?.status()).toBe(200);

  await page.waitForFunction(
    () =>
      ((
        window as typeof window & {
          __pubmaxPaintedMapTapPoints?: () => Array<unknown>;
        }
      ).__pubmaxPaintedMapTapPoints?.() ?? []).length > 0,
    undefined,
    // A wait, not a ceiling: the recorded envelope in perf/route-budgets.json
    // is 9.8-25.5s on this SwiftShader build, so a shorter wait here would
    // fail the very run whose figure it exists to record. The enforced ceiling
    // is the gated expect below and nothing else.
    { timeout: 60_000 },
  );
  const pinReadyMs = Date.now() - started;
  // The recorded figure in perf/route-budgets.json (routes./map.pinReady) is
  // re-measured from this annotation after a production-build run.
  test.info().annotations.push({ type: "pinReadyMs", description: `${pinReadyMs}` });
  // Software-rendered CI (SwiftShader) records the figure but does not enforce
  // the ceiling. PUBMAX_PIN_SLA_ENFORCE=1 drops the SwiftShader override for
  // this whole file as well as arming the ceiling, so the enforced run really
  // is the machine's own renderer.
  if (PIN_SLA_ENFORCED) {
    expect(
      pinReadyMs,
      `Cold /map/london took ${pinReadyMs}ms to paint a tappable pin, past the ` +
        `${PIN_READY_TARGET_MS}ms target in perf/route-budgets.json. That target comes ` +
        `down at each sweep and never up.`,
    ).toBeLessThanOrEqual(PIN_READY_TARGET_MS);
  }
});

async function preparePhoneMap(
  page: Page,
  viewport: { width: number; height: number },
  reducedMotion: "reduce" | "no-preference" = "reduce",
  path = "/map",
  tube: "urgent" | "routine" = "routine",
): Promise<void> {
  await page.setViewportSize(viewport);
  await page.emulateMedia({ reducedMotion });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    // See the cold-paint test above: the arrival card is answered so these
    // measurements really are the default berths.
    window.localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition(success: PositionCallback) {
          success({
            coords: {
              latitude: 51.515,
              longitude: -0.09,
              accuracy: 10,
            },
          } as GeolocationPosition);
        },
        watchPosition() { return 1; },
        clearWatch() {},
      },
    });
  });
  await installPositiveTonightResponse(page);
  await routeTubeStatus(page, tube);
  await page.route("**/api/pint-drops?city=*", (route) => route.fulfill({ json: { drops: [] } }));

  const response = await page.goto(path);
  expect(response?.status()).toBe(200);
  if (viewport.width <= 640) await expectMobileMapShellReady(page, 45_000);
  else await expect(page.locator(".mapLoading")).toBeHidden({ timeout: 45_000 });
}

async function openPhoneMap(
  page: Page,
  viewport: { width: number; height: number },
  reducedMotion: "reduce" | "no-preference" = "reduce",
  path = "/map",
  tube: "urgent" | "routine" = "routine",
): Promise<void> {
  await preparePhoneMap(page, viewport, reducedMotion, path, tube);
  // One bar: neither the old rail nor the map-floating category band.
  await expect(page.locator(".mobileMapRail")).toHaveCount(0);
  await expect(
    page.getByRole("group", { name: "Venue types" }),
  ).toHaveCount(0);
  await expect(await mobileMapShellControl(page, "nearMe")).toBeVisible();
  await expect(page.locator(".mapLoading")).toBeHidden({ timeout: 45_000 });
  await expect(page.locator(".maplibregl-canvas")).toBeVisible();
  await expect(page.locator(".maplibregl-ctrl-attrib-button")).toBeVisible();
}

async function installPositiveTonightResponse(page: Page): Promise<void> {
  const observedAt = new Date().toISOString();
  const startsAt = new Date(Date.now() + 60 * 60 * 1_000).toISOString();
  await page.route("**/api/whats-on**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        servedAt: new Date().toISOString(),
        rows: [
          {
            id: "mobile-map-chrome-tonight",
            venueId: "venue-xjf3n0",
            placeName: "The Arnos Arms",
            kind: "quiz",
            startsAt,
            title: "Pub quiz",
            source: { label: "Question One", url: "https://questionone.com/" },
            observedAt,
            confidence: "listed",
          },
        ],
        asOf: observedAt,
        sourceObservedAt: observedAt,
        sourceFreshnessKind: "dataset-generated",
      }),
    });
  });
}

async function tapRenderedCentre(
  page: Page,
  control: Locator,
  viewportWidth: number,
  label: string,
  scrollIntoView = true,
  visibleWithin?: Locator,
): Promise<void> {
  if (scrollIntoView) {
    await control.scrollIntoViewIfNeeded();
  }
  await control.click({ trial: true });
  // Geometry and hit-test come from ONE synchronous read, so they describe the
  // same frame. A separate boundingBox() round trip let the sheet settle in
  // between, and the hit-test then probed a point the control had left.
  const container = visibleWithin ? await visibleWithin.elementHandle() : null;
  const { box, containerBox, ownsCentre } = await control.evaluate(
    (element, within) => {
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
      const withinRect = within?.getBoundingClientRect();
      return {
        box: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
        containerBox: withinRect
          ? { x: withinRect.left, width: withinRect.width }
          : null,
        ownsCentre: hit === element || (hit !== null && element.contains(hit)),
      };
    },
    container,
  );
  expect(box.width, `${label} width`).toBeGreaterThanOrEqual(44);
  expect(box.height, `${label} height`).toBeGreaterThanOrEqual(44);
  expect(box.x, `${label} left`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${label} right`).toBeLessThanOrEqual(
    viewportWidth,
  );
  if (visibleWithin) {
    expect(containerBox, `${label} visible container has a box`).not.toBeNull();
    if (containerBox) {
      expect(box.x, `${label} clears its container left`).toBeGreaterThanOrEqual(
        containerBox.x,
      );
      expect(
        box.x + box.width,
        `${label} clears its container right`,
      ).toBeLessThanOrEqual(containerBox.x + containerBox.width);
    }
  }

  expect(ownsCentre, `${label} owns its centre point`).toBe(true);
  await control.click({
    position: { x: box.width / 2, y: box.height / 2 },
  });
}

/**
 * What floats over the phone map at rest: the top bar with its chip rows, the
 * Find pubs door, List, Near me and the map credit (i).
 */
for (const viewport of VIEWPORTS) {
  test(`${viewport.width}px Explore fits a top bar, pub list controls, a locate button and map credit`, async ({ page }) => {
    await seedAnsweredConsentAndPal(page);
    await openPhoneMap(page, viewport);
    const dock = page.getByRole("region", { name: "Explore controls" });
    const locate = await mobileMapShellControl(page, "nearMe");
    const list = page.getByRole("button", { name: "List view of venues on the map" });
    const credit = page.locator(".maplibregl-ctrl-attrib-button");
    const tab = page.getByRole("navigation", { name: "Primary" });
    const canvas = page.locator(".maplibregl-canvas");
    await expect(dock.getByRole("button")).toHaveCount(1);
    const findPubs = dock.getByRole("button", { name: "Find pubs", exact: true });
    await expect(findPubs).toBeVisible();
    await expect(list).toBeVisible();
    await findPubs.click();
    await expect(page.getByRole("heading", { name: "Pubs in this view" })).toBeVisible();
    await page.getByRole("button", { name: "Close pub list", exact: true }).click();
    const layers = await openMobileMapLayers(page);
    await expect(layers.getByRole("button", { name: "Plan a pub crawl", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dock).toBeVisible();
    const topBar = page.locator(".mapTopBar");
    const messages = topBar.getByRole("link", { name: /^Messages(?:, .+)?$/ });
    const activity = topBar.getByRole("link", { name: /^(?:Activity|Activity: .+)$/ });
    const profile = topBar.getByRole("link", { name: "You", exact: true });
    const pal = topBar.getByRole("link", { name: /^Pub Pal(?:, .+)?$/ });
    for (const accountDoor of [messages, activity, profile, pal]) {
      await expect(accountDoor).toBeVisible();
      const box = (await accountDoor.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    }
    await expect(topBar.locator(".siteNavBell")).toHaveCount(2);
    for (const chip of await topBar.locator(".mapChip, .exploreFilter").all()) {
      const dimensions = await chip.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const pill = getComputedStyle(element, "::before");
        return { height: rect.height, inset: pill.insetBlockStart };
      });
      expect(dimensions.height).toBeGreaterThanOrEqual(44);
      expect(dimensions.inset).toBe("3px");
    }
    await expect(topBar.getByRole("group", { name: "Drink" }).getByRole("button")).toHaveText(["Pints", "Wine", "More drinks"]);
    await expect(page.locator(".palSummon, .mapArrivalCard, .fairPintCard").filter({ visible: true })).toHaveCount(0);
    const dockBox = (await dock.boundingBox())!;
    const tabBox = (await tab.boundingBox())!;
    const canvasBox = (await canvas.boundingBox())!;
    expect(dockBox.x).toBeCloseTo(0, 0);
    expect(dockBox.width).toBeCloseTo(viewport.width, 0);
    expect(dockBox.y + dockBox.height).toBeLessThanOrEqual(tabBox.y + 12);
    expect(canvasBox.width).toBeGreaterThanOrEqual(viewport.width);
    const mapControls = [
      { label: "Search", control: await mobileMapShellControl(page, "search") },
      { label: "Near me", control: locate },
      { label: "Map credit", control: credit },
    ];
    for (const { label, control } of mapControls) {
      await expect(control).toBeVisible();
      const box = (await control.boundingBox())!;
      expect(box.width, `${label} width`).toBeGreaterThanOrEqual(44);
      expect(box.height, `${label} height`).toBeGreaterThanOrEqual(44);
      await expect(control).toBeEnabled();
      await control.click({ trial: true });
    }
    await credit.click();
    await expect(page.locator(".maplibregl-ctrl-attrib")).toContainText("OpenStreetMap contributors");
    await credit.click();
    await (await mobileMapShellControl(page, "filters")).click();
    await expect(page.locator('.mobileSheetPortal[data-sheet-kind="filters"]')).toBeVisible();
  });
}

test("List stays usable when map credit opens on a short phone", async ({ page }) => {
  await seedAnsweredConsentAndPal(page);
  await openPhoneMap(page, { width: 390, height: 568 });
  await page.locator(".maplibregl-ctrl-attrib-button").click();
  const list = page.getByRole("button", { name: "List view of venues on the map" });
  await expect(list).toBeVisible();
  await list.click();
  await expect(page.getByRole("heading", { name: "Pubs in this view" })).toBeVisible();
});

test("390px recorded map journey reaches Filters and a painted pin", async ({
  page,
}) => {
  const viewport = VIEWPORTS[0];
  await openPhoneMap(page, viewport, "no-preference");

  const filters = await mobileMapShellControl(page, "filters");
  await tapRenderedCentre(page, filters, viewport.width, "Filters");
  const filtersSheet = page.locator(
    '.mobileSheetPortal[data-sheet-kind="filters"]:visible',
  );
  await expect(filtersSheet).toHaveCount(1);

  await tapRenderedCentre(page, filtersSheet.locator(".mobileFilterDrink button"), viewport.width, "Drink choices");
  const drinks = page.locator('.mobileSheetPortal[data-sheet-kind="drink"]:visible');
  const wine = drinks
    .getByRole("group", { name: "Drink prices shown on the map" })
    .getByRole("button", { name: "Wine", exact: true });
  await tapRenderedCentre(page, wine, viewport.width, "Wine filter");
  await expect(wine).toHaveAttribute("aria-pressed", "true");

  // The sheet's way out is SurfaceNav's Home control now
  // (components/ui/surface-nav.tsx); the bespoke close button it replaced is
  // gone, and so is the class this used to tap.
  const closeDrinks = drinks.locator(".surfaceNavHome");
  await tapRenderedCentre(
    page,
    closeDrinks,
    viewport.width,
    "Close drink choices",
  );
  await expect(filtersSheet).toHaveCount(0);
  await expect(drinks).toHaveCount(0);

  const venueSheet = page.locator(
    '.mobileSheetPortal[data-sheet-kind="venue"]:visible',
  );
  await expect(page.locator(".maplibregl-canvas")).toBeVisible();

  // This used to guess where a pin was: a 20px grid of taps across the canvas,
  // hunting for one that opened a sheet, abandoned after a fixed number of
  // passes. Under parallel workers the map had not painted its pins before the
  // scan ran out, so a timing loss read as a product defect. Ask the map
  // instead. `paintedPinProbe.ts` answers with the viewport point of every pub
  // mark the map is drawing right now, already checked to survive collision,
  // to re-query to the same mark, and to carry no chrome on top of it.
  const paintedMarks = () =>
    page.evaluate(
      () =>
        (
          window as typeof window & {
            __pubmaxPaintedMapTapPoints?: () => Array<{
              kind: "pin" | "cluster";
              id: string;
              x: number;
              y: number;
            }>;
          }
        ).__pubmaxPaintedMapTapPoints?.() ?? [],
    );

  await expect
    .poll(async () => (await paintedMarks()).length, {
      message: "the phone map paints a pub mark the reader can tap",
      timeout: 60_000,
    })
    .toBeGreaterThan(0);

  // The map opens with the pubs gathered, so the walk in is the reader's own:
  // open a cluster until it hands over pins, then tap a pin. Every tap lands
  // on a mark the map is painting at that moment, so nothing here is a guess -
  // the loop only repeats because one cluster can open onto another.
  let tappedPinId = "";
  await expect
    .poll(
      async () => {
        if (await page.locator(".explorePinCard").count()) return true;
        const marks = await paintedMarks();
        const pin = marks.find((mark) => mark.kind === "pin");
        const target = pin ?? marks[0];
        if (!target) return false;
        if (pin) tappedPinId = pin.id;
        await page.mouse.click(target.x, target.y);
        // A cluster answers with a camera move. A pin opens its card.
        await expect.poll(() => page.evaluate(() => {
          const probe = (window as Window & { __pubmaxMapCamera?: { read: () => { moving: boolean; settling: boolean } } }).__pubmaxMapCamera;
          const camera = probe?.read();
          return camera ? !camera.moving && !camera.settling : false;
        })).toBe(true);
        return (await page.locator(".explorePinCard").count()) === 1;
      },
      { message: "a painted map pin receives its own tap", timeout: 90_000 },
    )
    .toBe(true);
  await expect(venueSheet).toHaveCount(0);
  await page.locator(".explorePinOpen").click();
  await expect(venueSheet).toHaveCount(1);
  // The sheet belongs to the pin that was tapped, not to some other selection:
  // an in-Map selection writes its venue to `?sel=` (lib/mapSelectionHistory).
  await expect
    .poll(() => new URL(page.url()).searchParams.get("sel"), {
      message: "the sheet belongs to the pin that was tapped",
    })
    .toBe(tappedPinId);
});

async function seedAnsweredConsentAndPal(page: Page, consentVisible = false): Promise<void> {
  // The pill wears a stored Pal only for the signed-in account that owns it.
  await installAuthDoubles(page, { analyticsConsent: consentVisible ? "pending" : "denied" });
  await page.addInitScript(({ visibleConsent, ownerId }) => {
    if (visibleConsent) {
      window.localStorage.removeItem("pubmaxx:analytics-consent:v1");
      window.sessionStorage.removeItem("pubmax:prompt-budget:v1");
      window.sessionStorage.setItem("pubmax:consent-answer-moment:v1", "venue-sheet");
    } else {
      window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    }
    window.localStorage.setItem("pubmax:e2e-defer-shell:v1", "now");
    const now = "2026-01-01T00:00:00.000Z";
    window.localStorage.setItem("pubmax_account_owner", ownerId);
    window.localStorage.setItem(
      "pubmax_pub_pal_v1",
      JSON.stringify({
        id: "pal-e2e",
        ownerId,
        name: "Ada",
        appearance: {},
        personality: {},
        voice: {},
        muted: false,
        hidden: false,
        proposalPreferences: {},
        masteryPoints: 0,
        createdAt: now,
        updatedAt: now,
      }),
    );
  }, { visibleConsent: consentVisible, ownerId: ACCOUNTS.A.id });
  // The auth doubles have no server session, so answer GET /api/pub-pal for
  // the same stored Pal, as the server does for its owner.
  await page.route("**/api/pub-pal", (route) => route.request().method() === "GET"
    ? route.fulfill({ json: {
        pal: {
          id: "pal-e2e", ownerId: ACCOUNTS.A.id, name: "Ada",
          appearance: {}, personality: {}, voice: {}, muted: false, hidden: false, proposalPreferences: {},
          masteryPoints: 0, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
        },
      } })
    : route.fallback());
  await seedSignedIn(page, "A");
}

function overlaps(a: Rect, b: Rect): boolean {
  return (
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  );
}

type SettlingScroller = HTMLElement & { scrollSettled?: Promise<void> };

// A preceding resize can emit scrollend before the key's own scroll starts.
// Wait for the scroll event that reaches the requested position instead.
async function scrollAndSettle(scroller: Locator, scroll: () => Promise<unknown>, target: "start" | "end" | "moved"): Promise<void> {
  await scroller.evaluate((element: SettlingScroller, target) => {
    element.scrollSettled = new Promise((resolve) => {
      let reached = false;
      const onScroll = () => {
        reached = target === "start" ? element.scrollTop <= 1
          : target === "end" ? element.scrollHeight - element.clientHeight - element.scrollTop <= 1
            : element.scrollTop > 0;
      };
      const onEnd = () => {
        if (!reached) return;
        element.removeEventListener("scroll", onScroll);
        element.removeEventListener("scrollend", onEnd);
        resolve();
      };
      element.addEventListener("scroll", onScroll);
      element.addEventListener("scrollend", onEnd);
    });
  }, target);
  await scroll();
  await scroller.evaluate((element: SettlingScroller) => element.scrollSettled);
}

for (const width of [641, 1440]) {
  test(`${width}px desktop credit and Share keep their hits`, async ({ page }) => {
    await seedAnsweredConsentAndPal(page);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      localStorage.setItem("pubmax-tour-v1-done", "1");
      localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    });
    await page.goto("/map/london");
    await expect(page.locator(".mapLoading")).toBeHidden({ timeout: 45_000 });
    const credit = page.locator(".maplibregl-ctrl-attrib");
    const toggle = credit.locator(".maplibregl-ctrl-attrib-button");
    const layers = page.locator(".mapLayersControl > button").first();
    const pal = page.locator(".palSummon");
    await expect(pal).toBeVisible({ timeout: 30_000 });
    for (const expanded of [false, true, false]) {
      if (expanded !== (await credit.evaluate((element) => element.classList.contains("maplibregl-compact-show")))) await toggle.click();
      await expect.poll(() => credit.evaluate((element) => element.getAnimations().length)).toBe(0);
      for (const control of [toggle, layers, pal]) {
        await expect(control).toBeVisible();
        await control.evaluate((element) => new Promise<void>((resolve) => {
          const observer = new IntersectionObserver(([entry]) => {
            if (entry.isIntersecting && entry.intersectionRect.width >= 8 && entry.intersectionRect.height >= 8) {
              observer.disconnect();
              resolve();
            }
          });
          observer.observe(element);
        }));
        expect(await coveredControls(control, { atRest: true })).toEqual([]);
      }
      if (expanded) await expect(credit).toContainText("Pub data © OpenStreetMap contributors (ODbL)");
    }
    await page.goto("/map/london?sel=venue-xjf3n0");
    const share = page.locator(".mapDrawer.right [data-venue-share]");
    await expect(share).toBeVisible({ timeout: 45_000 });
    await share.evaluate((element) => new Promise<void>((resolve) => {
      const drawer = element.closest<HTMLElement>(".springDrawer")!;
      const settled = () => drawer.style.getPropertyValue("--drawer-spring-transform") !== "" && drawer.style.willChange === "auto";
      if (settled()) return resolve();
      const observer = new MutationObserver(() => { if (settled()) { observer.disconnect(); resolve(); } });
      observer.observe(drawer, { attributes: true, attributeFilter: ["style"] });
    }));
    expect(await coveredControls(share, { atRest: true })).toEqual([]);
  });
}

// The credit measured here is MapLibre's own control, and it prints whatever
// the loaded style credits. On the live network the OpenFreeMap style did not
// load on a macOS runner (layout shard 3, PR #2473): it took longer than the
// 8s style-load timeout or failed, the map took its CARTO fallback, and the
// credit read "© OpenStreetMap contributors © CARTO". So a layout pin failed
// on a third-party server. (Aborting the OpenFreeMap style on top of the
// fixture gives that same failure, word for word.) The fixture answers both
// providers' style URLs at once, each with the credit its live style ships
// (LIVE_BASEMAP_CREDITS), so the map loads OpenFreeMap every time and the
// credit is the full-length line a reader sees. The service worker is blocked
// because a worker that controls the page fetches tiles.openfreemap.org
// itself, past page.route().
test.describe("story and credit placement", () => {
  test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

  for (const viewport of VIEWPORTS) {
    for (const consentVisible of [false, true]) {
      test(`${viewport.width}px story and credit stay clear with consent ${consentVisible ? "visible" : "answered"}`, async ({
        page,
      }, testInfo) => {
        await seedAnsweredConsentAndPal(page, consentVisible);
        await installDeterministicMapBasemap(page);
        await preparePhoneMap(page, viewport, "reduce", "/map/glasgow?band=subcrawl");
        await expect(page.locator(".mapLoading")).toBeHidden({ timeout: 45_000 });
        const chip = page.locator(".bandOnboardingChip");
        await expect(chip).toBeVisible();
        await expect(chip.locator("strong")).toHaveText("Subcrawl: Clockwork Orange loop");
        await expect(page.locator(".analyticsConsentPrompt")).toHaveCount(consentVisible ? 1 : 0);
        const credit = page.locator(".appShell .mapStage .maplibregl-ctrl-attrib");
        const toggle = credit.locator(".maplibregl-ctrl-attrib-button");
        await expect(toggle).toBeVisible({ timeout: 45_000 });

        for (const expanded of [false, true, false]) {
          if (expanded !== (await credit.evaluate((element) => element.classList.contains("maplibregl-compact-show")))) {
            await toggle.click();
          }
          await expect.poll(() => credit.evaluate((element) => element.getAnimations().length)).toBe(0);
          const measure = () => page.evaluate(() => {
            const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().toJSON() as Rect;
            const chip = document.querySelector(".bandOnboardingChip")!;
            const credit = document.querySelector(".maplibregl-ctrl-attrib")!;
            const inner = credit.querySelector<HTMLElement>(".maplibregl-ctrl-attrib-inner")!;
            const button = credit.querySelector(".maplibregl-ctrl-attrib-button")!;
            const buttonBox = button.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(inner);
            const textBoxes = Array.from(range.getClientRects()).filter((line) => line.width > 0 && line.height > 0);
            const ownsHit = (element: Element, rect = element.getBoundingClientRect()) => element.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
            return {
              chip: box(".bandOnboardingChip"),
              bar: box(".mapTopBar"),
              credit: box(".maplibregl-ctrl-attrib"),
              tab: box(".mobileTabBar"),
              dock: box(".exploreMapDock"),
              nearMe: box(".mobileMapLocateFab"),
              pal: document.querySelector(".palSummon")?.getBoundingClientRect().toJSON() as Rect | undefined,
              consent: document.querySelector(".analyticsConsentPrompt")?.getBoundingClientRect().toJSON() as Rect | undefined,
              button: buttonBox.toJSON() as Rect,
              buttonHit: ownsHit(button),
              storyHits: Array.from(chip.querySelectorAll("button")).map((action) => ownsHit(action)),
              text: inner.textContent,
              lines: new Set(textBoxes.map((line) => line.top)).size,
              textUnderButton: textBoxes.some((line) => line.left < buttonBox.right && buttonBox.left < line.right && line.top < buttonBox.bottom && buttonBox.top < line.bottom),
              links: Array.from(inner.querySelectorAll("a")).map((link) => ownsHit(link, link.getClientRects()[0])),
              storyClipped: Array.from(chip.querySelectorAll<HTMLElement>("strong, span")).some((element) => element.scrollHeight > element.clientHeight || element.scrollWidth > element.clientWidth),
            };
          });
          await expect.poll(async () => {
            const layout = await measure();
            return overlaps(layout.chip, layout.credit);
          }, { message: "the story clears the actual wrapped credit height" }).toBe(false);
          // The shortest phone has no room for all four: the story keeps its floor there.
          if (!(viewport.height < 600 && consentVisible && expanded)) {
            await expect.poll(async () => {
              const layout = await measure();
              return layout.chip.top - layout.bar.bottom;
            }, { message: "the story starts under the whole toolbar" }).toBeGreaterThanOrEqual(0);
          }
          const layout = await measure();
          expect(layout.chip.bottom).toBeLessThanOrEqual(layout.credit.top);
          expect(layout.credit.bottom).toBeLessThanOrEqual(layout.dock.top);
          expect(layout.credit.bottom).toBeLessThanOrEqual(layout.tab.top);
          expect(layout.credit.left).toBeGreaterThanOrEqual(0);
          expect(layout.credit.right).toBeLessThanOrEqual(viewport.width);
          expect(layout.button.width).toBeGreaterThanOrEqual(44);
          expect(layout.button.height).toBeGreaterThanOrEqual(44);
          expect(layout.buttonHit).toBe(true);
          expect(layout.storyHits).toEqual([true, true]);
          expect(layout.storyClipped).toBe(false);
          const storyText = chip.getByRole("region", { name: "Subcrawl: Clockwork Orange loop", exact: true });
          await expect(storyText).toHaveAttribute("tabindex", "0");
          const textViewport = await storyText.evaluate(element => ({
            height: element.clientHeight, width: element.clientWidth,
            scrollHeight: element.scrollHeight, scrollWidth: element.scrollWidth,
            overflow: getComputedStyle(element).overflowY,
          }));
          expect(textViewport.height).toBeGreaterThan(0);
          expect(textViewport.scrollWidth).toBeLessThanOrEqual(textViewport.width);
          expect(textViewport.overflow).toBe("auto");
          const documentScroll = await page.evaluate(() => ({ x: scrollX, y: scrollY }));
          const storyScrolls = textViewport.scrollHeight > textViewport.height;
          const pressInStory = async (key: "End" | "Home") => {
            await storyText.focus();
            await expect(storyText).toBeFocused();
            const atTarget = await storyText.evaluate((element, direction) => direction === "Home"
              ? element.scrollTop <= 1
              : element.scrollHeight - element.clientHeight - element.scrollTop <= 1, key);
            const press = () => page.keyboard.press(key);
            await (storyScrolls && !atTarget ? scrollAndSettle(storyText, press, key === "Home" ? "start" : "end") : press());
          };
          await pressInStory("End");
          expect(await storyText.evaluate(element =>
            element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(1);
          const lastLine = await storyText.locator("span").evaluate(element => {
            const range = document.createRange();
            range.selectNodeContents(element);
            const lines = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0);
            const last = lines.at(-1)!;
            const viewport = element.parentElement!.getBoundingClientRect();
            return { top: last.top, bottom: last.bottom, viewportTop: viewport.top, viewportBottom: viewport.bottom };
          });
          expect(lastLine.top).toBeGreaterThanOrEqual(lastLine.viewportTop);
          // scrollHeight rounds to an integer, while Range keeps subpixels.
          expect(lastLine.bottom).toBeLessThanOrEqual(lastLine.viewportBottom + 1);
          expect(await page.evaluate(() => ({ x: scrollX, y: scrollY }))).toEqual(documentScroll);
          const pressHome = async () => {
            await pressInStory("Home");
            expect(await storyText.evaluate(element => element.scrollTop)).toBe(0);
          };
          await pressHome();
          if (storyScrolls) {
            const textBox = (await storyText.boundingBox())!;
            const session = await page.context().newCDPSession(page);
            try {
              await scrollAndSettle(storyText, () => session.send("Input.synthesizeScrollGesture", {
                x: textBox.x + textBox.width / 2,
                y: textBox.y + textBox.height / 2,
                yDistance: -160,
                gestureSourceType: "touch",
                speed: 300,
              }), "moved");
              expect(await storyText.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
              expect(await page.evaluate(() => ({ x: scrollX, y: scrollY }))).toEqual(documentScroll);
              await testInfo.attach("story-touch-scroll", { body: await page.screenshot(), contentType: "image/png" });
            } finally {
              await session.detach();
            }
            await pressHome();
          }
          for (const action of await chip.getByRole("button").all()) {
            const box = (await action.boundingBox())!;
            expect(box.width).toBeGreaterThanOrEqual(44);
            expect(box.height).toBeGreaterThanOrEqual(44);
            expect(await coveredControls(action, { atRest: true })).toEqual([]);
          }
          for (const other of [layout.nearMe, layout.consent, ...(expanded ? [] : [layout.pal])].filter((box): box is Rect => !!box)) {
            expect(overlaps(layout.credit, other)).toBe(false);
            expect(overlaps(layout.chip, other)).toBe(false);
          }
          if (expanded) {
            expect(layout.text).toContain("Pub data © OpenStreetMap contributors (ODbL)");
            expect(layout.text).toContain("OpenFreeMap");
            expect(layout.text).toContain("OpenMapTiles");
            expect(layout.textUnderButton).toBe(false);
            expect(layout.links.length).toBeGreaterThan(0);
            expect(layout.links.every(Boolean)).toBe(true);
            if (viewport.width === 320) expect(layout.lines).toBe(4);
            await testInfo.attach("story-credit-geometry", { body: JSON.stringify(layout), contentType: "application/json" });
            await testInfo.attach("story-credit", { body: await page.screenshot(), contentType: "image/png" });
          }
        }
        await chip.getByRole("button", { name: "Dismiss Place story intro" }).click();
        await expect(chip).toHaveCount(0);
        await toggle.click();
        await expect(credit).toHaveClass(/maplibregl-compact-show/);
        await expect.poll(() => coveredControls(toggle, { atRest: true })).toEqual([]);
      });
    }
  }
});

for (const viewport of [
  { width: 320, height: 568 }, { width: 375, height: 667 },
  { width: 390, height: 667 }, { width: 390, height: 844 },
  { width: 768, height: 1024 }, { width: 1440, height: 900 },
]) {
  for (const largeText of [false, true]) {
    test(`${viewport.width}x${viewport.height} story and credit clear with ${largeText ? "large" : "normal"} text`, async ({ page }, testInfo) => {
      await seedAnsweredConsentAndPal(page, true);
      await installDeterministicMapBasemap(page);
      await preparePhoneMap(page, viewport, "reduce", "/map/glasgow?band=subcrawl");
      if (largeText) await page.addStyleTag({ content: "html { font-size: 150% !important; }" });
      const chip = page.locator(".bandOnboardingChip");
      await expect(chip).toBeVisible({ timeout: 45_000 });
      const toggle = page.locator(".maplibregl-ctrl-attrib-button");
      if (await toggle.isVisible()) await toggle.click();
      const heading = chip.locator("strong");
      const close = chip.getByRole("button", { name: "Dismiss Place story intro" });
      const bar = page.locator(".mapTopBar");
      const headingState = await heading.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const parent = element.parentElement!.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return { top: box.top, bottom: box.bottom, parentTop: parent.top, parentBottom: parent.bottom, clear: hit === element || !!hit && element.contains(hit) };
      });
      expect(headingState.top).toBeGreaterThanOrEqual(headingState.parentTop);
      expect(headingState.bottom).toBeLessThanOrEqual(headingState.parentBottom + 1);
      expect(headingState.clear).toBe(true);
      if (await bar.isVisible()) {
        const headingBox = (await heading.boundingBox())!;
        const barBox = (await bar.boundingBox())!;
        expect(headingBox.y).toBeGreaterThanOrEqual(barBox.y + barBox.height);
      }
      expect(await coveredControls(close, { atRest: true })).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath("story.png") });
    });
  }
}

// The DEFAULT berth, which no map case can reach.
//
// Every case above opens /map with a stored Pub Pal. The berth every OTHER
// phone route uses - the bare one, above the tab bar - is where the docked
// consent card sits. The floating create action once sat there too, an opaque
// 56px circle on the card's Allow / No thanks column that took its taps; it
// left with the five-tab dock (captain, 1 Nov 2026), and this case keeps the
// column the card's own.
//
// The assertion is hit-testing rather than geometry, because what the reader
// needs is not clearance, it is that pressing Allow records Allow.
//
// THE CARD IS EARNED, NOT MET ON ARRIVAL (lib/consentAnswerMoment.ts). It no
// longer mounts on first paint, so this case performs one real first-answer
// event before it measures anything. /places carries no pin and no venue sheet,
// and the surface under test has to STAY /places because that is where the map
// members are absent and the berth is the default one, so the answer here is
// the reader reaching a second route - which is what a list tap, a card link
// and a tab all come out as.
for (const viewport of VIEWPORTS) {
  test(`${viewport.width}px consent choices stay reachable in the default berth`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      window.localStorage.setItem("pubmax-tour-v1-done", "1");
      window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
      // Consent is deliberately UNDECIDED, and no other prompt holds the
      // session budget, so the card is the one on screen.
      window.localStorage.removeItem("pubmaxx:analytics-consent:v1");
      window.sessionStorage.removeItem("pubmax:prompt-budget:v1");
    });

    // Route one. `domcontentloaded` returns before React has hydrated, so the
    // first route is polled for rather than assumed: leaving too early would
    // leave it unrecorded and /places would be read as the first route instead.
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect
      .poll(
        () => page.evaluate(() =>
          window.sessionStorage.getItem("pubmax:consent-first-route:v1")),
        { timeout: 30_000 },
      )
      .not.toBeNull();

    // Route two, and the surface this case measures. /out used to be this
    // off-map route; it 308s to /tonight now (Oct 2026), so the city picker,
    // an ordinary off-map page with the dock, stands in.
    const response = await page.goto("/places");
    expect(response?.status()).toBe(200);
    await expectStreamedPageSettled(page);

    const prompt = page.locator(".analyticsConsentPrompt");
    // Present, or this case would pass by measuring nothing.
    await expect(prompt).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".mobileTabBar").filter({ visible: true })).toBeVisible();
    // And the map members really are absent, so this IS the default berth.
    await expect(page.locator(".palSummon")).toHaveCount(0);

    for (const label of ["Allow", "No thanks"]) {
      const button = prompt.getByRole("button", { name: label, exact: true });
      await expect(button).toBeVisible();
      const box = await button.boundingBox();
      expect(box, `${label} has a box`).not.toBeNull();
      expect(box!.height, `${label} keeps the tap floor`).toBeGreaterThanOrEqual(44);
      const owner = await page.evaluate(
        ({ x, y }) => {
          const hit = document.elementFromPoint(x, y);
          if (!hit) return "nothing";
          if (hit.closest(".analyticsConsentPrompt")) return "prompt";
          return hit.className || hit.tagName;
        },
        { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 },
      );
      expect(owner, `${label} receives its own tap`).toBe("prompt");
    }

    // DOCKED, above the tab bar and clear of the answer. The foot is measured
    // against the RESERVED LANE rather than .mobileTabBar's own box: that
    // element is a full-bleed padded container holding the pill, so its top
    // edge sits above the lane the body reserves and measuring against it
    // would call a flush card 10px adrift. --tabbar-h is the one number both
    // the bar and the body's clearance read (components/nav/mobileNav.css).
    const promptBox = await prompt.boundingBox();
    expect(promptBox, "the consent card has a box").not.toBeNull();
    expect(promptBox!.x, "the card is full bleed").toBeLessThanOrEqual(1);
    expect(promptBox!.width, "the card is full bleed")
      .toBeGreaterThanOrEqual(viewport.width - 1);
    const lane = await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.cssText = "position:fixed;visibility:hidden;height:var(--tabbar-h)";
      document.body.append(probe);
      const height = probe.getBoundingClientRect().height;
      probe.remove();
      return height;
    });
    expect(
      Math.abs(promptBox!.y + promptBox!.height - (viewport.height - lane)),
      "the card sits on the reserved tab-bar lane",
    ).toBeLessThanOrEqual(1);

    // And it covers nothing the reader came for: the first link in the page's
    // main is what the card may never stand over.
    const firstListing = page.locator("main a").first();
    if (await firstListing.count() > 0) {
      const listingBox = await firstListing.boundingBox();
      if (listingBox && listingBox.width > 0 && listingBox.height > 0) {
        const overlaps =
          promptBox!.x < listingBox.x + listingBox.width
          && listingBox.x < promptBox!.x + promptBox!.width
          && promptBox!.y < listingBox.y + listingBox.height
          && listingBox.y < promptBox!.y + promptBox!.height;
        expect(overlaps, "the docked card covers the first listing").toBe(false);
      }
    }

    // Pressing it records the choice, and no compose control comes back.
    await prompt.getByRole("button", { name: "No thanks", exact: true }).click();
    await expect(prompt).toHaveCount(0);
    await expect(page.getByTestId("create-fab")).toHaveCount(0);
  });
}

for (const viewport of VIEWPORTS) {
  test(`${viewport.width}px phone chrome leads with Explore and keeps the tab targets usable`, async ({
    page,
  }) => {
    await openPhoneMap(page, viewport);

    const primary = page.getByRole("navigation", { name: "Primary" });
    await expect(primary.locator("a").first()).toHaveAttribute("href", "/map#explore");
    await expect(primary.locator("a").first()).toHaveAttribute("aria-label", "Explore");
    await expect(primary.getByRole("link", { name: "Vibes", exact: true })).toHaveCount(1);
    await expect(primary.locator('a[href="/social"]')).toHaveCount(1);
    await expect(primary.locator('a[href="/pal"]')).toHaveCount(0);
    await expect(primary.locator("a")).toHaveCount(PHONE_NAV_ITEMS.length);
    for (const tab of await primary.locator("a").all()) {
      const box = await tab.boundingBox();
      expect(box, "every primary tab has a box").not.toBeNull();
      expect(
        box!.height,
        `${viewport.width}px tab keeps the 44px tap floor`,
      ).toBeGreaterThanOrEqual(44);
    }
  });
}

for (const viewport of VIEWPORTS) {
  test(`${viewport.width}px tab highlight stays inside the dock pill`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    });
    await page.goto("/social");
    const primary = page.getByRole("navigation", { name: "Primary", exact: true });
    await expect(primary).toHaveCount(1);
    const list = primary.locator(".mobileTabList");
    await expect(list).toHaveCount(1);
    await expect(list).toBeVisible();
    await expect(primary.getByRole("link", { name: "Social", exact: true }))
      .toHaveAttribute("aria-current", "page");
    await expect(list.locator(".mobileTabHighlight")).toHaveCount(1);
    const fit = await list.evaluate((element) => {
      const list = element.getBoundingClientRect();
      const highlight = element.querySelector(".mobileTabHighlight")!.getBoundingClientRect();
      return { list, highlight };
    });
    expect(fit.highlight.left).toBeGreaterThanOrEqual(fit.list.left - 0.5);
    expect(fit.highlight.right).toBeLessThanOrEqual(fit.list.right + 0.5);
    expect(fit.highlight.top).toBeGreaterThanOrEqual(fit.list.top - 0.5);
    expect(fit.highlight.bottom).toBeLessThanOrEqual(fit.list.bottom + 0.5);
  });
}


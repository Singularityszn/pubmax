import { expect, test, type Locator, type Page } from "@playwright/test";

import { PERFORMANCE_BUDGETS } from "../lib/performanceBudgets";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import {
  expectMobileMapShellReady,
  mobileMapShellControl,
  routeTubeStatus,
} from "./helpers/mobileMapShell";

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 320, height: 568 },
] as const;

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
    // The first-visit arrival card is ANSWERED on purpose: it is a
    // full-width member of this very lane, and it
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

// A preceding resize can emit scrollend before the key's own scroll starts.
// Wait for the scroll event that reaches the requested position instead.

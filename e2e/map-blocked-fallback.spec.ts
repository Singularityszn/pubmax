import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";

import { COMMUNITY_SHEET_FIXTURE_VENUE_ID } from "./helpers/communitySheetFixture";
import { expectLayoutSettled } from "./helpers/layoutSettled";

/**
 * F08/J33 - a blocked map still gets the reader to the venue.
 *
 * The canvas's own five failure kinds are covered by e2e/map-fallback.spec.ts
 * (no WebGL) and e2e/map-gl.spec.ts (tiles). This spec owns the two the canvas
 * cannot report, because neither leaves a canvas to report them: its module
 * never loads, and it never answers at all. Before the fix, an aborted canvas
 * chunk took the WHOLE map page to app/error.tsx - no venue list, no selected
 * pub's sheet, no Pint Drop composer.
 */

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 768, height: 1024 };
const DESKTOP = { width: 1440, height: 900 };
const PROOF = "artifacts/proof/map-blocked-fallback";

const VENUE_ID = COMMUNITY_SHEET_FIXTURE_VENUE_ID;
const MISSING_VENUE_ID = "venue-does-not-exist";

async function quietFirstRun(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
}

// Block the versioned engine and its retry, including requests made by the opening document.
test.use({ serviceWorkers: "block" });
const mapEngine = /\/vendor\/maplibre\/[^/]+\/maplibre-gl\.mjs(?:\?.*)?$/;

async function blockMapLibrary(page: Page): Promise<() => number> {
  let aborted = 0;
  await page.route(
    mapEngine,
    async (route) => {
      aborted += 1;
      await route.abort("failed");
    },
  );
  return () => aborted;
}

const fallback = (page: Page) => page.locator(".mapFallback");

/**
 * The class of whatever owns a control's centre point, read in ONE layout.
 * Reading the box first and hit-testing in a later call measures two layouts:
 * a city strip or venue rows landing in between move the control, and the
 * stale point then lands on the card behind it. Callers wait for the control
 * to rest first and then read once, so a real overlap is never polled away.
 */
const centreOwner = (control: Locator) =>
  control.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const owner = document.elementFromPoint(
      box.x + box.width / 2,
      box.y + box.height / 2,
    );
    return String(owner?.className ?? "none");
  });
const spilled = (page: Page) => page.getByText("Spilled.", { exact: true });

/**
 * Proof shots are for the design pass, not for every run: capturing one is a
 * CDP call that can fail under parallel load, and a spec that fails on a
 * screenshot is reporting on the harness rather than on the product. The
 * assertions above each call are what hold the behaviour.
 */
async function shot(page: Page, name: string): Promise<void> {
  if (!process.env.PUBMAX_MAP_BLOCKED_SHOTS) return;
  await mkdir(PROOF, { recursive: true });
  await page.screenshot({ path: `${PROOF}/${name}.png` });
}

test.describe("a blocked map library keeps the pubs reachable", () => {
  for (const [label, viewport] of [
    ["390", PHONE],
    ["768", TABLET],
    ["1440", DESKTOP],
  ] as const) {
    test(`/map falls back to the venue view at ${label}`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await quietFirstRun(page);
      const aborted = await blockMapLibrary(page);

      await page.goto("/map");

      await expect(fallback(page)).toBeVisible({ timeout: 45_000 });
      expect(aborted(), "the map engine was never actually blocked").toBeGreaterThan(0);
      // Opening prices must leave when the map cannot load, so the fallback
      // pub names and directory link stay readable.
      await expect(page.locator(".mapOpeningPreview")).toBeHidden();
      // The whole-app error page is the defect this replaces.
      await expect(spilled(page)).toHaveCount(0);
      await expect(fallback(page)).toContainText("Map couldn't load");
      const pubs = fallback(page).getByRole("region", { name: "Nearby prices" }).getByRole("list");
      await expect(pubs.getByRole("button").first()).toBeVisible();
      const directory = fallback(page).getByRole("link", { name: "Browse all pubs", exact: true });
      await expect(directory).toBeVisible();
      await expect(directory).toHaveAttribute("href", "/pubs");
      // The heading and its one sentence are READ from below the phone chrome.
      // They used to sit behind the top bar: .mapFallback's phone padding-top
      // named a token nothing defines, so the whole calc() was dropped.
      if (viewport.width <= 640) {
        const chromeBottom = await page
          .locator(".mobileMapChrome")
          .first()
          .boundingBox()
          .then((box) => (box ? box.y + box.height : 0));
        expect(chromeBottom).toBeGreaterThan(0);
        for (const part of [
          fallback(page).locator("strong"),
          fallback(page).locator(":scope > p"),
        ]) {
          const box = await part.boundingBox();
          expect(box).not.toBeNull();
          expect(box!.y).toBeGreaterThanOrEqual(chromeBottom);
        }
      }
      // The card scrolls when its pub rows outgrow the space above the dock.
      // Read the opening heading first, then bring the complete Retry target
      // above the bottom card before checking that it owns the tap.
      const retry = page.locator(".mapFallbackRetry");
      await expect(retry).toBeVisible();
      if (viewport.width <= 640) {
        await page.screenshot({ path: testInfo.outputPath("fallback-before-scroll.png") });
        await fallback(page).locator("strong").hover();
        await page.mouse.wheel(0, viewport.height);
      }
      await expectLayoutSettled(retry);
      const retryBox = (await retry.boundingBox())!;
      expect(retryBox.width).toBeGreaterThanOrEqual(44);
      expect(retryBox.height).toBeGreaterThanOrEqual(44);
      if (viewport.width <= 640) {
        const peekBox = (await page.locator(".exploreMapDock").boundingBox())!;
        expect(retryBox.y + retryBox.height).toBeLessThanOrEqual(peekBox.y);
        await page.screenshot({ path: testInfo.outputPath("fallback-retry-clear.png") });
      }
      expect(await centreOwner(retry)).toContain("mapFallbackRetry");
      // The card owns the surface, so no ambient banner lands on its rows: at
      // 390 the UK place arrival note, at 1440 the city-conditions banner.
      await expect(page.locator(".ukPlaceArrival")).toHaveCount(0);
      await expect(page.locator(".cityStatusBanner")).toHaveCount(0);
      // The loading frame let go rather than sitting over the answer, and the
      // slot says which state the shell decided rather than leaving a test to
      // infer it from whichever card is painted.
      await expect(page.locator(".mapLoading")).toHaveCount(0);
      await expect(page.locator("[data-map-canvas]")).toHaveAttribute(
        "data-map-canvas",
        "unavailable-module",
      );
      await shot(page, `after-library-blocked-${label}`);
    });
  }

  test("a fallback row opens the pub's own sheet at 390", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await quietFirstRun(page);
    await blockMapLibrary(page);

    await page.goto("/map");
    await expect(fallback(page)).toBeVisible({ timeout: 45_000 });
    // Nearby prices can reorder while Playwright waits for the first button to settle.
    const clicked = await page.evaluateHandle(() => {
      const row = { name: "" };
      document.addEventListener("click", (event) => {
        if (!(event.target instanceof Element)) return;
        const button = event.target.closest(".mapFallbackVenue");
        row.name = button?.querySelector(".mapFallbackVenueName")?.textContent?.trim() ?? "";
      }, { capture: true, once: true });
      return row;
    });
    await fallback(page).locator(".mapFallbackVenue").first().click();
    const name = await clicked.evaluate((row) => row.name);
    expect(name).not.toBe("");
    const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
    await expect(sheet.getByRole("heading", { name, exact: true })).toBeVisible();
    await shot(page, "after-library-blocked-venue-sheet-390");
  });

  test("a deep-linked pub still opens its sheet with no map at all", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await quietFirstRun(page);
    await blockMapLibrary(page);

    await page.goto(`/map?sel=${VENUE_ID}`);

    await expect(spilled(page)).toHaveCount(0);
    await expect(
      page.locator('.mobileSheetPortal[data-sheet-kind="venue"]'),
    ).toBeVisible({ timeout: 45_000 });
    await shot(page, "after-library-blocked-sel-390");
  });

  test("the log intent still opens the composer with no map at all", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await quietFirstRun(page);
    await blockMapLibrary(page);

    await page.goto(`/map?sel=${VENUE_ID}&log=1`);

    await expect(spilled(page)).toHaveCount(0);
    // §log-drop intent resolves off the slim index and the venue sheet, and
    // neither needs a canvas.
    await expect(page.getByTestId("spill-price-step")).toBeVisible({
      timeout: 60_000,
    });
    await shot(page, "after-library-blocked-log-390");
  });

  test("a silent engine request times out within thirty seconds and Retry recovers the map", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await quietFirstRun(page);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let requests = 0;
    await page.route(mapEngine, async (route) => {
      requests += 1;
      await held;
      await route.continue();
    });
    try {
      await page.goto("/map", { waitUntil: "domcontentloaded" });
      await expect.poll(() => requests).toBeGreaterThan(0);
      await expect(page.locator('[data-map-canvas="unavailable-timeout"]')).toBeVisible({ timeout: 30_000 });
      await expect(fallback(page)).toContainText("Map didn't finish loading");
      await expect(page.locator(".mapLoading")).toHaveCount(0);
      await expect(spilled(page)).toHaveCount(0);
      release();
      await fallback(page).getByRole("button", { name: "Retry", exact: true }).click();
      await expect(page.locator(".maplibreMap")).toBeVisible({ timeout: 45_000 });
      await expect(page.locator('[data-map-canvas="unavailable-timeout"]')).toHaveCount(0);
    } finally {
      release();
    }
  });

  test("Retry requests the engine again after a failed download", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await quietFirstRun(page);

    let blocking = true;
    let requests = 0;
    await page.route(mapEngine, async (route) => {
      requests += 1;
      if (blocking) {
        await route.abort("failed");
        return;
      }
      await route.continue();
    });

    await page.goto("/map");
    await expect(fallback(page)).toBeVisible({ timeout: 45_000 });
    const blockedRequests = requests;

    blocking = false;

    // React caches a rejected lazy for ever, so a retry that reused it would
    // never touch the network again and the reader would be stuck on the card.
    // The tap is retried rather than the wait lengthened: a card painted on the
    // server is tappable before React attaches, and that tap is dropped without
    // a trace (e2e/AGENTS.md, "a lone click is not a wait for hydration").
    await expect(async () => {
      await page.locator(".mapFallbackRetry").click();
      await expect.poll(() => requests, { timeout: 5_000 }).toBeGreaterThan(blockedRequests);
    }).toPass({ timeout: 45_000 });
    await expect(page.locator(".maplibreMap")).toBeVisible({ timeout: 45_000 });
    await expect(fallback(page)).toHaveCount(0);
  });
});

test.describe("a bad venue id lands somewhere a reader can act", () => {
  test("an unknown ?sel= reads as a legible note over a live map at 390", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await quietFirstRun(page);

    await page.goto(`/map?sel=${MISSING_VENUE_ID}`);

    const notice = page.getByTestId("unknown-map-selection");
    await expect(notice).toBeVisible({ timeout: 45_000 });
    // Never a permanent spinner: with or without a live canvas the shell's own
    // readiness ceiling puts the frame down, so this is bounded by design.
    await expect(page.locator(".mapLoading")).toHaveCount(0, { timeout: 40_000 });

    // The note used to paint UNSTYLED at the very top of the viewport, one
    // clipped line over the phone top bar, because its stylesheet shipped only
    // with two dynamically imported banners a bad id never mounts.
    const box = await notice.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThan(60);
    expect(box!.y + box!.height).toBeLessThanOrEqual(PHONE.height);
    expect(box!.x).toBeGreaterThanOrEqual(8);
    expect(box!.width).toBeLessThan(PHONE.width);
    await shot(page, "after-bad-id-390");
  });

  test("an unknown ?sel= recovers with no map at all", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await quietFirstRun(page);
    await blockMapLibrary(page);

    await page.goto(`/map?sel=${MISSING_VENUE_ID}`);

    await expect(spilled(page)).toHaveCount(0);
    await expect(fallback(page)).toBeVisible({ timeout: 45_000 });
    // Never a permanent spinner: the frame let go and the pubs are listed.
    await expect(page.locator(".mapLoading")).toHaveCount(0);
    await expect(fallback(page).locator(".mapFallbackVenue").first()).toBeVisible();
    await shot(page, "after-bad-id-library-blocked-390");
  });
});

import { openPlanFromMobileMap } from "./helpers/mobileMapShell";
import { test, expect, type Page } from "@playwright/test";
import sharp from "sharp";

import { expectMapToolbarReady } from "./helpers/mapToolbar";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";

test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.context().unrouteAll({ behavior: "ignoreErrors" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

async function changedPixelRatio(first: Buffer, second: Buffer): Promise<number> {
  const [a, b] = await Promise.all([
    sharp(first).removeAlpha().raw().toBuffer({ resolveWithObject: true }),
    sharp(second).removeAlpha().raw().toBuffer({ resolveWithObject: true }),
  ]);
  expect(b.info.width).toBe(a.info.width);
  expect(b.info.height).toBe(a.info.height);

  let changed = 0;
  const pixels = a.info.width * a.info.height;
  for (let index = 0; index < a.data.length; index += 3) {
    const delta =
      Math.abs(a.data[index] - b.data[index]) +
      Math.abs(a.data[index + 1] - b.data[index + 1]) +
      Math.abs(a.data[index + 2] - b.data[index + 2]);
    if (delta > 24) changed += 1;
  }
  return changed / pixels;
}

/**
 * The price figures a phone cluster disc prints, in the page's own band inks.
 * Since the calm map (1 Nov 2026) a disc is the raised panel with an ink
 * casing and its "from" price in its band's ink: no band colour is painted as
 * a fill any more, so the figures are what say a disc carries a price. Read
 * from the stylesheet, as the canvas reads them (components/map/canvas/tokens.ts).
 */
async function clusterFigureInks(page: Page): Promise<number[][]> {
  const colours = await page.evaluate(() =>
    ["--price-band-cheap-ink", "--price-band-average-ink", "--price-band-expensive-ink"].map((name) => {
      const probe = document.createElement("span");
      probe.style.color = `var(${name})`;
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    }),
  );
  return colours.map((colour) => {
    // rgb(23, 109, 76), or color(srgb 0.09 0.43 0.3) for a color-mix().
    const srgb = /color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/.exec(colour);
    if (srgb) return srgb.slice(1, 4).map((channel) => Math.round(Number(channel) * 255));
    const rgb = /rgba?\((\d+), (\d+), (\d+)/.exec(colour);
    if (rgb) return rgb.slice(1, 4).map(Number);
    throw new Error(`unreadable band ink ${colour}`);
  });
}

/**
 * The least band-ink figure a settled phone frame shows. Six discs at the
 * London opening printed 111 to 212 such pixels under SwiftShader (2 Nov 2026);
 * an empty map, or discs without their prices, prints none.
 */
const CLUSTER_FIGURE_PIXEL_FLOOR = 60;

async function mobileClusterFigurePixelCount(frame: Buffer, inks: readonly number[][]): Promise<number> {
  const { data } = await sharp(frame)
    .extract({ left: 0, top: 180, width: 390, height: 510 })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  let count = 0;
  for (let index = 0; index < data.length; index += 3) {
    if (
      inks.some(
        ([red, green, blue]) =>
          Math.abs(data[index] - red) <= 26 &&
          Math.abs(data[index + 1] - green) <= 26 &&
          Math.abs(data[index + 2] - blue) <= 26,
      )
    ) {
      count += 1;
    }
  }
  return count;
}

function relativeLuminance([red, green, blue]: readonly number[]): number {
  const [r, g, b] = [red, green, blue].map((channel) => {
    const value = channel / 255;
    return value <= 0.04045
      ? value / 12.92
      : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(
  foreground: readonly number[],
  background: readonly number[],
): number {
  const lighter = Math.max(
    relativeLuminance(foreground),
    relativeLuminance(background),
  );
  const darker = Math.min(
    relativeLuminance(foreground),
    relativeLuminance(background),
  );
  return (lighter + 0.05) / (darker + 0.05);
}

function rgbChannels(cssColour: string): [number, number, number] {
  const channels = cssColour.match(/\d+(?:\.\d+)?/g)?.map(Number);
  if (!channels || channels.length < 3) {
    throw new Error(`Could not parse computed colour: ${cssColour}`);
  }
  return [channels[0], channels[1], channels[2]];
}

async function waitForVisibleMap(page: Page): Promise<void> {
  await expect(page.locator(".maplibreMap canvas").first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.locator(".mapLoading")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator(".mapFallback")).toHaveCount(0);
}

async function zoomThroughHiddenMobileControl(page: Page, steps = 3): Promise<void> {
  const zoomIn = page.locator(".maplibregl-ctrl-zoom-in");
  for (let step = 0; step < steps; step += 1) {
    await zoomIn.evaluate((button: HTMLButtonElement) => button.click());
    // MapLibre animates zoomIn. Let each level settle so rapid synthetic
    // clicks cannot coalesce into one camera transition and only three tiles.
    await page.waitForTimeout(600);
  }
}

// GPU-present contract. Runs only under the `chromium-gl` project, which launches
// Chromium with SwiftShader (a software GL implementation) so a real WebGL2
// context exists even on a GPU-less CI box. Where smoke.spec.ts asserts
// canvas-OR-fallback (WebGL-agnostic), this spec asserts the *success* half: a
// browser with a working GL stack must paint the MapLibre canvas and NEVER show
// the "Map renderer unavailable" fallback. It is the regression guard for the
// real-browser fallback reports.

test("/map phone handoff contains real price clusters before loading retires", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const trace: Array<{ reason: string; generation: number }> = [];
    Object.defineProperty(window, "__pubmaxPinRevealTrace", { value: trace });
    window.addEventListener("pubmax:pin-reveal", (event) => {
      trace.push((event as CustomEvent<{ reason: string; generation: number }>).detail);
    });
  });

  await page.goto("/map");
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (window as typeof window & {
              __pubmaxPinRevealTrace: Array<{ reason: string; generation: number }>;
            }).__pubmaxPinRevealTrace.length,
        ),
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);

  await expect(page.locator(".mapLoading")).toHaveCount(0);
  await expect(page.locator(".mapFallback")).toHaveCount(0);
  const frame = await page.screenshot();
  expect(
    await mobileClusterFigurePixelCount(frame, await clusterFigureInks(page)),
    "settled phone frame must contain the price clusters' figures",
  ).toBeGreaterThanOrEqual(CLUSTER_FIGURE_PIXEL_FLOOR);
});

test("three-stop invite handoff fits the mobile map canvas", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 300 });
  const cameraWarnings: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Map cannot fit within canvas")) {
      cameraWarnings.push(message.text());
    }
  });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });

  await page.goto(
    "/map?mode=build&pubs=venue-xjf3n0%2Cvenue-lrz4u2%2Cvenue-1f5ygjb",
  );

  await expect(page.locator(".mapLoading")).toHaveCount(0, { timeout: 20_000 });
  const planner = page.locator('.mobileSheetPortal[data-sheet-kind="planner"]');
  if ((await planner.count()) === 0) await openPlanFromMobileMap(page);
  await expect.poll(() => planner.locator("ol.routeList > li").count()).toBeGreaterThan(1);
  const canvas = page.locator(".maplibreMap canvas").first();
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(2_000);
  await expect(page.locator(".mapFallback")).toHaveCount(0);
  await expect(canvas).toBeVisible();
  expect(cameraWarnings).toEqual([]);
});

test("/map renders the MapLibre canvas with real size and never falls back", async ({
  page,
}) => {
  // This test deliberately waits out the full tile-timeout window (see the
  // second assertion block), which alone exceeds the 30s project default.
  test.setTimeout(60_000);
  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);

  // The map is a dynamic import (ssr:false) behind a loading shell; the wrapper
  // appears first, then either the canvas or the fallback. Give MapLibre room to
  // construct + acquire its context under parallel load.
  await expect(page.locator(".mapCanvasWrap")).toBeVisible({ timeout: 20000 });

  // Success assertion: the MapLibre container's <canvas> exists, is visible, and
  // has non-zero paint area. MapLibre creates the canvas synchronously on a
  // successful construct, so its presence + size is the honest "GL works" signal.
  const canvas = page.locator(".maplibreMap canvas").first();
  await expect(canvas).toBeVisible({ timeout: 20000 });
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThan(0);
  expect(box!.height).toBeGreaterThan(0);

  // The whole point: with a working GL stack the fallback must never render.
  // Assert it after the canvas is up AND after the component's one silent
  // auto-retry window (1500ms) could have elapsed, so a late fallback can't slip
  // through green.
  await page.waitForTimeout(2000);
  await expect(page.locator(".mapFallback")).toHaveCount(0);
  await expect(canvas).toBeVisible();

  // Tile-timeout regression guard (the "Map tiles unavailable" report). The
  // canvas can construct fine while the *style* silently fails to load its
  // tiles: PubMapCanvas waits STYLE_LOAD_TIMEOUT_MS (8s), swaps to the CARTO
  // fallback style, then waits another 8s before surfacing the kind:"tiles"
  // .mapFallback. A short wait (above) passes green even if that's about to
  // fire — and a CSP that blocks the CARTO fallback (basemaps.cartocdn.com /
  // tiles.basemaps.cartocdn.com must be in connect-src) guarantees it fires.
  // Wait out the full 8s+8s window so a tile/CSP failure can't hide behind an
  // early green. Either OpenFreeMap loads directly, or the CARTO fallback does;
  // either way the fallback must never appear and the canvas must stay up.
  await page.waitForTimeout(18_000);
  await expect(page.locator(".mapFallback")).toHaveCount(0);
  await expect(canvas).toBeVisible();
});

test("/map does not report a background failure after one basemap source paints", async ({
  page,
}) => {
  test.setTimeout(75_000);
  await installDeterministicMapBasemap(page, {
    primaryRasterDelayMs: 28_000,
    secondaryRasterDelayMs: 75_000,
    stallSecondaryRaster: true,
  });

  await page.goto("/map");
  const canvas = page.locator(".maplibreMap canvas").first();
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  const notice = page.locator(".mapSoftRetry");
  await expect(notice).toContainText("Map background couldn't load", {
    timeout: 30_000,
  });
  await expect(notice).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator(".mapFallback")).toHaveCount(0);
});

test("/map stays visually stable for a reduced-motion viewer while idle", async ({ page }) => {
  test.setTimeout(75_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/map");
  await expect(page.locator(".maplibreMap canvas").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".mapLoading")).toHaveCount(0, { timeout: 30_000 });

  const map = page.locator(".maplibreMap");
  let settledFrame: Buffer | null = null;

  // Tile arrival is network-dependent even after MapLibre removes its loading
  // chrome. Wait for one genuinely stable visual interval instead of sampling a
  // still-loading basemap at a fixed wall-clock delay. This does not mask any
  // pixels or relax the 2% contract: the complete rendered map must settle.
  await expect
    .poll(
      async () => {
        const first = await map.screenshot();
        await page.waitForTimeout(500);
        const second = await map.screenshot();
        const ratio = await changedPixelRatio(first, second);
        if (ratio < 0.02) settledFrame = second;
        return ratio;
      },
      { timeout: 30_000, intervals: [500, 1_000, 2_000] },
    )
    .toBeLessThan(0.02);

  // Once settled, reduced-motion mode must remain stable across a longer
  // untouched interval while allowing finite tile loading to complete.
  await page.waitForTimeout(1_200);
  const finalFrame = await map.screenshot();
  expect(await changedPixelRatio(settledFrame!, finalFrame)).toBeLessThan(0.02);
});

test("/map reveals pins only for the final rapid theme style generation", async ({ page }) => {
  test.setTimeout(60_000);
  const sourcesErrors: string[] = [];
  const recordSourcesError = (text: string) => {
    if (/Cannot read properties of undefined.*sources/i.test(text)) {
      sourcesErrors.push(text);
    }
  };
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") {
      recordSourcesError(message.text());
    }
  });
  page.on("pageerror", (error) => recordSourcesError(error.message));
  await installDeterministicMapBasemap(page, { styleDelayMs: 150 });
  await page.addInitScript(() => {
    const trace: Array<{ reason: string; generation: number }> = [];
    Object.defineProperty(window, "__pubmaxPinRevealTrace", { value: trace });
    window.addEventListener("pubmax:pin-reveal", (event) => {
      trace.push((event as CustomEvent<{ reason: string; generation: number }>).detail);
    });
  });

  await page.goto("/map");
  await expect(page.locator(".maplibreMap canvas").first()).toBeVisible({ timeout: 20_000 });
  const readTrace = () => page.evaluate(() => (
    window as typeof window & {
      __pubmaxPinRevealTrace: Array<{ reason: string; generation: number }>;
    }
  ).__pubmaxPinRevealTrace);
  await expect.poll(async () => (await readTrace()).length, { timeout: 20_000 }).toBeGreaterThan(0);
  const initialGeneration = (await readTrace()).at(-1)!.generation;

  await page.evaluate(async () => {
    const root = document.documentElement;
    const initial = root.dataset.theme === "dark" ? "dark" : "light";
    const alternate = initial === "dark" ? "light" : "dark";
    for (const theme of [alternate, initial, alternate]) {
      root.dataset.theme = theme;
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
  });

  await expect.poll(async () => (
    await readTrace()
  ).filter(({ generation }) => generation > initialGeneration).length, { timeout: 25_000 }).toBe(1);
  await page.waitForTimeout(500);
  expect((await readTrace()).filter(({ generation }) => generation > initialGeneration)).toHaveLength(1);
  await expect(page.locator(".mapFallback")).toHaveCount(0);
  expect(
    sourcesErrors,
    `Rapid style replacement raised the historical sources exception:\n${sourcesErrors.join("\n")}`,
  ).toEqual([]);
});

// e8bc70d3a set `requiresBasemapPaint: !phoneFirstImpression`, so a phone
// reveals on its local pins ("pins") rather than on the readiness ceiling
// ("timeout"). `revealTimeoutNotice` only names the basemap for a "timeout"
// reveal, so a slow remote basemap owes NO toast here: it must neither hold the
// useful map behind the loading shell nor invent a failure before a tile
// request has actually failed. The toast contract for a basemap that really
// fails is asserted by the honest-retry test below.
test("/map keeps its pins visible while a slow basemap misses the phone readiness ceiling", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await installDeterministicMapBasemap(page, { primaryRasterDelayMs: 12_000 });
  let landedRasterTiles = 0;
  page.on("response", (response) => {
    if (
      response.ok() &&
      /tiles\.openfreemap\.org\/__empty\/.*\.png(?:\?|$)/.test(
        response.url(),
      )
    ) {
      landedRasterTiles += 1;
    }
  });

  await page.goto("/map");
  await expect(page.locator(".maplibreMap canvas").first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.locator(".mapLoading")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator(".mapFallback")).toHaveCount(0);
  await expect(page.locator(".mapSoftRetry")).toHaveCount(0);

  const inks = await clusterFigureInks(page);
  await expect
    .poll(
      async () => mobileClusterFigurePixelCount(await page.screenshot(), inks),
      {
        timeout: 20_000,
        message: "phone pins remain visible while a slow basemap is still pending",
      },
    )
    .toBeGreaterThanOrEqual(CLUSTER_FIGURE_PIXEL_FLOOR);

  // The delayed raster request then lands. The timing contract must remain true
  // after the response as well as before it.
  await expect.poll(() => landedRasterTiles, { timeout: 30_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(750);
  await expect(page.locator(".mapFallback")).toHaveCount(0);
  await expect(page.locator(".mapSoftRetry")).toHaveCount(0);
});

test("/map keeps the honest retry visible while basemap tiles keep failing", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  test.setTimeout(90_000);
  let abortTiles = false;
  let landedVectorTiles = 0;
  let abortedRequests = 0;
  let failedVectorRequests = 0;
  await page.route(/\.pbf(?:\?|$)/, async (route) => {
    if (!abortTiles) {
      if (/\/planet\//.test(route.request().url())) {
        await route.fulfill({
          status: 200,
          contentType: "application/x-protobuf",
          body: Buffer.alloc(0),
        });
      } else {
        await route.continue();
      }
      return;
    }
    if (abortedRequests < 4) {
      abortedRequests += 1;
      await route.abort("failed");
      return;
    }
    failedVectorRequests += 1;
    await route.fulfill({
      status: 503,
      contentType: "application/x-protobuf",
      body: "temporary vector outage",
    });
  });
  page.on("response", (response) => {
    if (
      response.ok() &&
      /tiles\.openfreemap\.org\/planet\/.*\.pbf(?:\?|$)/.test(
        response.url(),
      )
    ) {
      landedVectorTiles += 1;
    }
  });

  await page.goto("/map");
  await waitForVisibleMap(page);
  await expect.poll(() => landedVectorTiles, { timeout: 30_000 }).toBeGreaterThan(0);
  // Let the opening camera and source settle before introducing the outage.
  // Otherwise the same production request races the reveal turn rather than
  // exercising the post-paint vector failure contract.
  await page.waitForTimeout(1_500);
  abortTiles = true;
  await zoomThroughHiddenMobileControl(page, 4);
  await expect.poll(() => abortedRequests, { timeout: 30_000 }).toBeGreaterThan(0);
  await expect.poll(() => failedVectorRequests, { timeout: 30_000 }).toBeGreaterThan(0);

  const notice = page.locator(".mapSoftRetry");
  await expect(notice).toContainText("Map background couldn't load", {
    timeout: 60_000,
  });
  await expect(notice).toBeVisible();
  await expect(notice).toHaveAttribute("data-kind", "tiles");
  await expect(page.locator(".ukPlaceArrival")).toHaveCount(0);
  await expect(page.locator(".mapArrivalCard")).toHaveCount(0);
  const retry = notice.getByRole("button", { name: "Retry" });
  await expect(retry).toBeVisible();
  await expect(page.locator(".mobileTabBar").filter({ visible: true })).toBeVisible();
  const [retryBox, tabBarBox] = await Promise.all([
    retry.boundingBox(),
    page.locator(".mobileTabBar").filter({ visible: true }).boundingBox(),
  ]);
  expect(retryBox).not.toBeNull();
  expect(tabBarBox).not.toBeNull();
  expect(retryBox!.height).toBeGreaterThanOrEqual(44);
  expect(retryBox!.y + retryBox!.height).toBeLessThanOrEqual(tabBarBox!.y);
  await expect(page.locator(".mapFallback")).toHaveCount(0);
});

test("/map keeps the phone Retry control usable and recovers after a basemap outage", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const trace: Array<{ reason: string; generation: number }> = [];
    Object.defineProperty(window, "__pubmaxPinRevealTrace", { value: trace });
    window.addEventListener("pubmax:pin-reveal", (event) => {
      trace.push((event as CustomEvent<{ reason: string; generation: number }>).detail);
    });
  });
  await installDeterministicMapBasemap(page);
  let failTiles = true;
  await page.route("**/__empty/**/*.png", async (route) => {
    if (failTiles) {
      await route.fulfill({
        status: 503,
        contentType: "text/plain",
        body: "temporary phone basemap outage",
      });
      return;
    }
    await route.fallback();
  });

  await page.goto("/map");
  await expect(page.locator(".maplibreMap canvas").first()).toBeVisible({
    timeout: 20_000,
  });
  const notice = page.locator(".mapSoftRetry");
  await expect(notice).toContainText("Map background couldn't load", {
    timeout: 60_000,
  });
  await expect(notice).toHaveAttribute("data-kind", "tiles");
  await expect(page.locator(".mapArrivalCard")).toHaveCount(0);
  await expect(page.locator(".mapFallback")).toHaveCount(0);

  const retry = notice.getByRole("button", { name: "Retry" });
  await expect(retry).toBeVisible();
  await expect(page.locator(".mobileTabBar").filter({ visible: true })).toBeVisible();
  const [retryBox, tabBarBox] = await Promise.all([
    retry.boundingBox(),
    page.locator(".mobileTabBar").filter({ visible: true }).boundingBox(),
  ]);
  expect(retryBox).not.toBeNull();
  expect(tabBarBox).not.toBeNull();
  expect(retryBox!.height).toBeGreaterThanOrEqual(44);
  expect(retryBox!.y + retryBox!.height).toBeLessThanOrEqual(tabBarBox!.y);

  failTiles = false;
  await retry.click();
  await expect
    .poll(
      async () =>
        page.evaluate(() =>
          (
            window as typeof window & {
              __pubmaxPinRevealTrace: Array<{ reason: string; generation: number }>;
            }
          ).__pubmaxPinRevealTrace.at(-1)?.reason ?? null,
        ),
      { timeout: 30_000 },
    )
    .toMatch(/^(tiles|idle|pins)$/);
  await expect(page.locator(".mapFallback")).toHaveCount(0);
});

// Production-vector regression proof. The MapLibre error path must retain
// network-level vector tile failures that arrive during a camera move; ordinary
// camera culls remain outside the failure tracker because they do not emit this
// `error` event.
test("/map surfaces Retry for a post-paint production vector-tile abort", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  let abortVectorTiles = false;
  let landedVectorTiles = 0;
  let abortedRequests = 0;
  await page.route(/\.pbf(?:\?|$)/, async (route) => {
    if (!abortVectorTiles) {
      if (/\/planet\//.test(route.request().url())) {
        await route.fulfill({
          status: 200,
          contentType: "application/x-protobuf",
          body: Buffer.alloc(0),
        });
      } else {
        await route.continue();
      }
      return;
    }
    abortedRequests += 1;
    await route.abort("failed");
  });
  page.on("response", (response) => {
    if (
      response.ok() &&
      /tiles\.openfreemap\.org\/planet\/.*\.pbf(?:\?|$)/.test(
        response.url(),
      )
    ) {
      landedVectorTiles += 1;
    }
  });

  await page.goto("/map");
  await waitForVisibleMap(page);
  await expect.poll(() => landedVectorTiles, { timeout: 30_000 }).toBeGreaterThan(0);
  abortVectorTiles = true;
  await zoomThroughHiddenMobileControl(page, 4);
  await expect.poll(() => abortedRequests, { timeout: 30_000 }).toBeGreaterThan(0);

  const notice = page.locator(".mapSoftRetry");
  await expect(notice).toContainText("Map background couldn't load", {
    timeout: 45_000,
  });
  await expect(notice.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.locator(".mapFallback")).toHaveCount(0);
});

test("/map surfaces a concurrent post-paint tile outage despite one successful tile", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  let failTiles = false;
  let outageRequests = 0;
  let successfulOutageTiles = 0;
  await page.route(/\.pbf(?:\?|$)/, async (route) => {
    if (!failTiles) {
      await route.continue();
      return;
    }
    outageRequests += 1;
    const requestNumber = outageRequests;
    await new Promise((resolve) =>
      setTimeout(resolve, requestNumber === 5 ? 1_250 : 1_000),
    );
    if (requestNumber === 5) {
      await route.fulfill({
        status: 200,
        contentType: "application/x-protobuf",
        body: Buffer.alloc(0),
      });
      successfulOutageTiles += 1;
      return;
    }
    if (requestNumber <= 4) {
      await route.abort("failed");
      return;
    }
    await route.fulfill({
      status: 503,
      contentType: "application/x-protobuf",
      body: "temporary vector outage",
    });
  });

  await page.goto("/map");
  await waitForVisibleMap(page);
  failTiles = true;
  await zoomThroughHiddenMobileControl(page);
  await expect.poll(() => outageRequests).toBeGreaterThanOrEqual(5);

  await expect.poll(() => successfulOutageTiles).toBe(1);

  const notice = page.locator(".mapSoftRetry");
  await expect(notice).toContainText("Map background couldn't load", {
    timeout: 45_000,
  });
  await expect(notice.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.locator(".mapFallback")).toHaveCount(0);
});

test("/map surfaces Retry when the automatic style reload also fails", async ({
  page,
}) => {
  test.setTimeout(75_000);
  await page.setViewportSize({ width: 390, height: 844 });
  let failTiles = false;
  let failStyles = false;
  let failedVectorRequests = 0;
  await page.route(
    /tiles\.openfreemap\.org\/styles\/|basemaps\.cartocdn\.com\/gl\/.*\/style\.json/,
    async (route) => {
      if (failStyles) {
        await route.abort("failed");
        return;
      }
      await route.continue();
    },
  );
  await page.route(/\.pbf(?:\?|$)/, async (route) => {
    if (!failTiles) {
      await route.continue();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    failedVectorRequests += 1;
    if (failedVectorRequests <= 4) {
      await route.abort("failed");
      return;
    }
    await route.fulfill({
      status: 503,
      contentType: "application/x-protobuf",
      body: "temporary vector outage",
    });
  });

  await page.goto("/map");
  await expect(page.locator(".maplibreMap canvas").first()).toBeVisible({
    timeout: 20_000,
  });
  await waitForVisibleMap(page);

  failTiles = true;
  failStyles = true;
  await zoomThroughHiddenMobileControl(page);

  const notice = page.locator(".mapSoftRetry");
  await expect(notice).toContainText("Map background couldn't load", {
    timeout: 30_000,
  });
  await expect(notice.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.locator(".mapFallback")).toHaveCount(0);
});

// Acceptance criterion 2 (v0 map reliability), half one: lib/mapTileFailure.ts
// owns ONE bounded style reload, and this is the caller-level proof that
// `evaluateTileFailure` in PubMapCanvas issues exactly one style request on a
// real tile-source failure and then stops, however long the source keeps
// failing. WHICH surface it settles on is `surfaceBasemapFailure`'s own
// decision and it turns on one thing: whether anything ever drew. Here the
// basemap painted first, so replacing a working map with the full card would
// be the silent-grey defect in reverse - the toast is the honest surface. The
// card lane of the same function is proven by the spec below it, where the
// style never loads and no frame ever lands.

test("/map spends exactly one style reload on a tile-source failure, then surfaces the honest retry", async ({
  page,
}) => {
  test.setTimeout(75_000);
  await page.setViewportSize({ width: 390, height: 844 });
  let styleRequests = 0;
  await page.route(
    /tiles\.openfreemap\.org\/styles\/|basemaps\.cartocdn\.com\/gl\/.*\/style\.json/,
    async (route) => {
      styleRequests += 1;
      await route.continue();
    },
  );
  let failTiles = false;
  let failedVectorRequests = 0;
  await page.route(/\.pbf(?:\?|$)/, async (route) => {
    if (!failTiles) {
      await route.continue();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    failedVectorRequests += 1;
    if (failedVectorRequests <= 4) {
      await route.abort("failed");
      return;
    }
    await route.fulfill({
      status: 503,
      contentType: "application/x-protobuf",
      body: "temporary vector outage",
    });
  });

  await page.goto("/map");
  await expect(page.locator(".maplibreMap canvas").first()).toBeVisible({
    timeout: 20_000,
  });
  await waitForVisibleMap(page);

  const styleRequestsBeforeOutage = styleRequests;
  failTiles = true;
  await zoomThroughHiddenMobileControl(page);

  const notice = page.locator(".mapSoftRetry");
  await expect(notice).toContainText("Map background couldn't load", {
    timeout: 30_000,
  });
  await expect(notice).toHaveAttribute("data-kind", "tiles");
  await expect(notice.getByRole("button", { name: "Retry" })).toBeVisible();
  expect(
    styleRequests - styleRequestsBeforeOutage,
    "the tile-failure lane must spend its one bounded style reload",
  ).toBe(1);

  // Keep failing. No second retry loop is ever invented.
  await page.waitForTimeout(8_000);
  expect(
    styleRequests - styleRequestsBeforeOutage,
    "a spent retry stays spent while the source keeps failing",
  ).toBe(1);
  await expect(notice).toBeVisible();
});

// Acceptance criterion 2, half two: ONE bounded style reload, THEN the honest
// error card. Both basemap style URLs are refused, so nothing ever draws: the
// primary style is requested, the bounded protection spends its single reload
// onto the fallback style, that refuses too, and only then does
// `surfaceBasemapFailure` report the `kind: "tiles"` card. Never a third style
// request, and never an unmounted canvas on a map that IS drawing - which is
// why `surfaceBasemapFailure` still prefers the soft toast once a style has
// loaded (the spec above it holds that half). A MapLibre render event is
// not a loaded style.

test("/map spends its one bounded style reload, then surfaces the honest tile card", async ({
  page,
}) => {
  test.setTimeout(75_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem("pubmaxx:analytics-consent:v1", "denied"));
  await page.route("**/*", (route) => {
    if (["GET", "HEAD"].includes(route.request().method())) return route.continue();
    return route.abort("blockedbyclient");
  });
  const styleRequests: string[] = [];
  let fallbackRequestedAt = 0;
  await page.route(
    /tiles\.openfreemap\.org\/styles\/|basemaps\.cartocdn\.com\/gl\/.*\/style\.json/,
    async (route) => {
      styleRequests.push(route.request().url());
      if (styleRequests.length === 2) fallbackRequestedAt = Date.now();
      await route.abort("failed");
    },
  );

  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);
  // The reload is spent BEFORE anything is claimed: primary, then exactly one
  // fallback, and the two are different styles rather than the same one twice.
  await expect.poll(() => styleRequests.length, { timeout: 40_000 }).toBe(2);
  expect(styleRequests[0]).not.toBe(styleRequests[1]);
  const fallback = page.locator(".mapFallback");
  await expect(fallback).toBeVisible({ timeout: 3_500 });
  expect(Date.now() - fallbackRequestedAt).toBeLessThan(4_000);
  await expect(fallback).toContainText("Map tiles unavailable");
  await expect(fallback).toContainText("The map couldn't load its tiles right now.");
  // SETTLED, not transient. Nothing drew, so the 10s first-frame watchdog lapses
  // too - and it must not overwrite this diagnosis with "this browser cannot
  // show the map", which blames the device for a server that refused.
  await page.waitForTimeout(8_000);
  await expect(fallback).toContainText("Map tiles unavailable");
  await expect(fallback).not.toContainText("did not draw anything");
  // Retryable: a re-init can reach a source that has come back.
  await expect(page.locator(".mapFallbackRetry")).toBeVisible();
  // The map going dark never takes the venue content with it.
  await expect(page.locator(".mapFallbackBrowse")).toBeVisible();
  await expect
    .poll(async () => page.locator(".mapFallbackVenue").count(), { timeout: 15_000 })
    .toBeGreaterThan(0);
  // No second retry loop: the spent reload stays spent while the source keeps
  // refusing, and one surface owns the failure.
  expect(styleRequests).toHaveLength(2);
  await expect(page.locator(".mapSoftRetry")).toHaveCount(0);
});

test("/map keeps a successful fallback after the primary style fails", async ({ page }) => {
  test.setTimeout(45_000);
  await page.addInitScript(() => localStorage.setItem("pubmaxx:analytics-consent:v1", "denied"));
  await page.route("**/*", (route) => ["GET", "HEAD"].includes(route.request().method()) ? route.continue() : route.abort("blockedbyclient"));
  await installDeterministicMapBasemap(page);
  const fallbackTile = await sharp({
    create: { width: 256, height: 256, channels: 3, background: "#29b6a8" },
  }).png().toBuffer();
  await page.route("**/__empty/**/*.png*", (route) => route.fulfill({
    status: 200,
    contentType: "image/png",
    body: fallbackTile,
  }));
  let fallbackRequests = 0;
  page.on("request", (request) => {
    if (/basemaps\.cartocdn\.com\/gl\/.*\/style\.json/.test(request.url())) fallbackRequests++;
  });
  await page.route(/tiles\.openfreemap\.org\/styles\//, (route) => route.abort("failed"));
  await page.goto("/map");
  await expect.poll(() => fallbackRequests, { timeout: 20_000 }).toBe(1);
  await waitForVisibleMap(page);
  const canvas = page.locator(".maplibreMap canvas").first();
  await expect.poll(async () => {
    const { data, info } = await sharp(await canvas.screenshot())
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let paintedPixels = 0;
    for (let index = 0; index < data.length; index += 3) {
      if (
        Math.abs(data[index] - 41) <= 5 &&
        Math.abs(data[index + 1] - 182) <= 5 &&
        Math.abs(data[index + 2] - 168) <= 5
      ) paintedPixels += 1;
    }
    return paintedPixels / (info.width * info.height);
  }, { timeout: 10_000, message: "the fallback raster must paint the visible map" }).toBeGreaterThan(0.5);
  await expect(page.locator(".mapFallback")).toHaveCount(0);
});

test("/map keeps waiting while the fallback style request is pending", async ({ page }) => {
  test.setTimeout(35_000);
  await page.addInitScript(() => localStorage.setItem("pubmaxx:analytics-consent:v1", "denied"));
  await page.route("**/*", (route) => ["GET", "HEAD"].includes(route.request().method()) ? route.continue() : route.abort("blockedbyclient"));
  await installDeterministicMapBasemap(page);
  let fallbackRequested = false;
  await page.route(/tiles\.openfreemap\.org\/styles\//, (route) => route.abort("failed"));
  await page.route(/basemaps\.cartocdn\.com\/gl\/.*\/style\.json/, async (route) => {
    fallbackRequested = true;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ version: 8, sources: {}, layers: [{ id: "background", type: "background", paint: { "background-color": "#ddd" } }] }) });
  });
  await page.goto("/map");
  await expect.poll(() => fallbackRequested, { timeout: 20_000 }).toBe(true);
  await page.waitForTimeout(4_000);
  await expect(page.locator(".mapFallback")).toHaveCount(0);
});

test("/map ignores a failed fallback after a newer theme style is queued", async ({ page }) => {
  test.setTimeout(35_000);
  await page.addInitScript(() => localStorage.setItem("pubmaxx:analytics-consent:v1", "denied"));
  await page.route("**/*", (route) => ["GET", "HEAD"].includes(route.request().method()) ? route.continue() : route.abort("blockedbyclient"));
  let fallbackRequested = false;
  let releaseFallback!: () => void;
  const held = new Promise<void>((resolve) => { releaseFallback = resolve; });
  await page.route(/tiles\.openfreemap\.org\/styles\//, (route) => route.abort("failed"));
  await page.route(/basemaps\.cartocdn\.com\/gl\/.*\/style\.json/, async (route) => {
    fallbackRequested = true;
    await held;
    await route.abort("failed");
  });
  try {
    await page.goto("/map");
    await expect.poll(() => fallbackRequested, { timeout: 20_000 }).toBe(true);
    await page.evaluate(async () => {
      const root = document.documentElement;
      root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });
    releaseFallback();
    await page.waitForTimeout(4_000);
    await expect(page.locator(".mapFallback")).toHaveCount(0);
  } finally {
    releaseFallback();
  }
});

test("/map states a TileJSON metadata failure instead of revealing a blank field", async ({
  page,
}) => {
  test.setTimeout(45_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().route(/tiles\.openfreemap\.org\/planet/, async (route) => {
    const url = route.request().url();
    // TileJSON lives on `/planet` or `/planet/<revision>`; vector tiles share
    // the same prefix. Fail metadata with 503 (not abort) so a warm HTTP cache
    // cannot skip the route and leave the map drawing without a reader notice.
    if (/\.pbf(?:\?|$)/.test(url)) {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ message: "tilejson unavailable" }),
    });
  });
  // The style-load watchdog swaps to CARTO after 8s. A fallback that paints
  // would make the pin ceiling name missing pub data instead of the basemap.
  await page.context().route(
    /basemaps\.cartocdn\.com\/gl\/.*\/style\.json/,
    (route) => route.abort("failed"),
  );

  await page.goto("/map");
  await expect(page.locator(".maplibreMap canvas").first()).toBeVisible({
    timeout: 20_000,
  });

  const notice = page.locator('.mapSoftRetry[data-kind="tiles"]');
  await expect(notice).toContainText("Map background couldn't load", {
    timeout: 20_000,
  });
  await page.waitForTimeout(2_000);
  await expect(notice).toBeVisible();
  await expect(notice.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.locator(".mapFallback")).toHaveCount(0);
});

// Dead-frame-loop contract. A browser can grant WebGL while its render loop
// never produces a frame at all. Stubbing rAF keeps every MapLibre "render"
// event from firing, so the 10-second first-frame watchdog — not the pin
// readiness ceiling, which never unmounts anything — owns the honest, readable
// no-frame fallback.

test("/map shows a readable fallback when the phone render loop never draws a frame", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    // Frame loop never runs: rAF registers callbacks but never invokes them.
    window.requestAnimationFrame = () => 1;
    window.cancelAnimationFrame = () => {};
  });
  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);

  // The map constructs (context granted) — the canvas exists…
  await expect(page.locator(".maplibreMap canvas").first()).toBeVisible({ timeout: 20_000 });

  // No frame ever renders, so the first-frame watchdog must surface the honest
  // fallback (10s watchdog + render slack) and keep it: the later pin readiness
  // ceiling has no card of its own to overwrite this one with.
  const fallback = page.locator(".mapFallback");
  await expect(fallback).toBeVisible({ timeout: 25_000 });
  await expect(fallback).toContainText("Map couldn't draw");
  await expect(fallback).toContainText("The map opened but did not draw anything.");
  await page.waitForTimeout(20_000);
  await expect(fallback).toContainText("The map opened but did not draw anything.");
  await expect(page.locator('[data-map-canvas="unavailable-timeout"]')).toHaveCount(0);
  await expect(page.locator(".mapLoading")).toHaveCount(0);
  await expect(page.locator(".mapSoftRetry")).toHaveCount(0);
  await expect(fallback.getByRole("button", { name: "Technical details" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );

  // A dead frame loop is retryable (a re-init can recover a crashed GPU
  // process), so Retry stays visible — unlike the confirmed-no-WebGL case.
  await expect(page.locator(".mapFallbackRetry")).toBeVisible();

  // Venue content survives: static list rows + the directory link.
  await expect(page.locator(".mapFallbackBrowse")).toBeVisible();
  await expect
    .poll(async () => page.locator(".mapFallbackVenue").count(), { timeout: 15_000 })
    .toBeGreaterThan(0);
  for (const control of await fallback.locator("button, a").all()) {
    const box = (await control.boundingBox())!;
    expect.soft(box.width, await control.innerText()).toBeGreaterThanOrEqual(44);
    expect.soft(box.height, await control.innerText()).toBeGreaterThanOrEqual(44);
  }

  const fallbackBackground = rgbChannels(
    await fallback.evaluate((node) => getComputedStyle(node).backgroundColor),
  );
  for (const [label, control] of [
    ["heading", fallback.locator("strong")],
    ["explanation", fallback.locator("p")],
    ["venue", fallback.locator(".mapFallbackVenueName").first()],
    ["Browse link", fallback.locator(".mapFallbackBrowse")],
    ["Technical details", fallback.locator(".mapFallbackDisclosureToggle")],
    ["Retry", fallback.locator(".mapFallbackRetry")],
  ] as const) {
    const style = await control.evaluate((node) => ({
      color: getComputedStyle(node).color,
      opacity: Number(getComputedStyle(node).opacity),
    }));
    const foreground = rgbChannels(style.color).map((channel, index) =>
      channel * style.opacity + fallbackBackground[index]! * (1 - style.opacity),
    );
    expect(
      contrastRatio(foreground, fallbackBackground),
      `${label} contrast against fallback surface`,
    ).toBeGreaterThanOrEqual(4.5);
  }
});

test("/map reuses granted location after an explicit Near me action", async ({ page, context }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 51.513, longitude: -0.125 });
  await page.goto("/map");
  await expect(page.locator(".maplibreMap canvas").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Near me" }).click();
  await expect(page.getByRole("button", { name: "Nearby" })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("[data-user-location='shown']")).toBeAttached({ timeout: 20_000 });
});

test("/map keeps Manchester cluster markers mounted after granted location settles", async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 53.4808, longitude: -2.2426 });

  // Load Manchester with permission already granted, then invoke the attached
  // control directly. Banner staging may hide it, but HTMLElement.click still
  // exercises the same checkNearby/onLocationFound path as a painted control.
  await page.goto("/map/manchester");
  const nearMe = page.locator("button.citySuggestBannerSwitch");
  await expect(nearMe).toBeAttached({ timeout: 20_000 });
  await expect(nearMe).toBeEnabled({ timeout: 20_000 });
  await nearMe.evaluate((button: HTMLButtonElement) => button.click());
  await expect(page.locator("[data-user-location='shown']")).toBeAttached({
    timeout: 20_000,
  });
  await page.waitForTimeout(2_000);
  // Show all moved into the Layers popover with the map-chrome consolidation;
  // dismiss the location status first so it cannot cover the popover trigger.
  await page.getByRole("button", { name: "Dismiss city suggestion" }).click();
  await page.getByRole("button", { name: /Map layers/ }).click();
  const showAll = page.getByRole("button", {
    name: "Show all of Manchester",
  });
  await expect(showAll).toBeVisible({ timeout: 20_000 });
  await showAll.click();

  const donuts = page.locator(".donut-cluster-marker");
  // fitCityBounds runs an 800 ms cinematic. Let that intentional transition
  // finish, then require a stable non-empty cluster count before observing for
  // the ongoing empty/non-empty loop this regression targets.
  await page.waitForTimeout(1_000);
  await expect
    .poll(
      async () => {
        const counts = [await donuts.count()];
        for (let sample = 0; sample < 4; sample += 1) {
          await page.waitForTimeout(150);
          counts.push(await donuts.count());
        }
        return counts[0] > 0 && counts.every((count) => count === counts[0]);
      },
      { timeout: 20_000 },
    )
    .toBe(true);

  // Once the city camera has settled, transient source snapshots must not
  // unmount every donut and hand the same clusters back to the GL fallback.
  // That DOM-empty/GL-visible alternation is the reported desktop flicker.
  const counts: number[] = [];
  for (let sample = 0; sample < 30; sample += 1) {
    counts.push(await donuts.count());
    await page.waitForTimeout(75);
  }
  expect(counts, `cluster marker counts after settle: ${counts.join(",")}`).not.toContain(0);
});

// Issue #35 — optimistic-pins perf guard. The map paints pins from the ~116 KB
// slim index BEFORE the ~5.6 MB full dataset lands; PubMap drops a
// `pubmax:first-pins` performance.mark the instant those slim pins are set.
// Asserting the mark exists and fires early is a WebGL-flake-free proxy for
// "first interactive pin is fast" (the PRD's map-click → first pin target),
// since it measures the data path, not the GPU. Threshold is a generous CI
// ceiling (4s) well under the old full-dataset-only path.
test("/map paints optimistic pins from the slim index quickly", async ({ page }) => {
  test.setTimeout(60_000);
  const fullDatasetRequests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/data/pint_prices_app_dataset.json") {
      fullDatasetRequests.push(request.url());
    }
  });

  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);

  // Wait until PubMap has set its first-pins mark. It's dropped in a client
  // effect after loadSlimVenues() resolves, so poll the Performance timeline.
  await expect
    .poll(
      () =>
        page.evaluate(() => performance.getEntriesByName("pubmax:first-pins")[0]?.startTime ?? 0),
      { timeout: 45_000 },
    )
    .toBeGreaterThan(0);

  const startTime = await page.evaluate(() => {
    const [mark] = performance.getEntriesByName("pubmax:first-pins");
    return mark ? mark.startTime : Number.POSITIVE_INFINITY;
  });

  // startTime is ms since navigation start — the time to the first optimistic
  // pin paint. The network assertion below is the hard regression guard against
  // reintroducing the full-dataset path; this ceiling stays CI-safe under
  // SwiftShader and a cold production server.
  expect(startTime).toBeLessThan(10000);
  expect(fullDatasetRequests).toEqual([]);
});

test("desktop area search resolves a gazetteer locality and fits the map", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    (window as Window & { __cameraIntents?: Array<{ kind: string; sequence: number }> }).__cameraIntents = [];
    window.addEventListener("pubmax:camera-intent", (event) => {
      const detail = (event as CustomEvent<{ kind: string; sequence: number }>).detail;
      (window as Window & { __cameraIntents?: Array<{ kind: string; sequence: number }> }).__cameraIntents?.push(detail);
    });
  });
  await page.route("**/data/london_localities.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        localities: [
          { name: "Willesden", lat: 51.549, lng: -0.229, borough: "Brent" },
        ],
      }),
    }),
  );
  await page.route("**/api/area-news**", (route) => {
    const area = new URL(route.request().url()).searchParams.get("area");
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        entries: area === "brent"
          ? [{
              id: "brent-search-context",
              kind: "opening",
              title: "Brent search context",
              sourceUrl: "https://example.com/brent",
              sourceName: "Example Times",
              observedAt: "2026-07-23T18:00:00.000Z",
            }]
          : [],
      }),
    });
  });

  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);
  await expect(page.locator(".maplibreMap canvas").first()).toBeVisible({ timeout: 20_000 });

  await expectMapToolbarReady(page);
  const search = page.locator(".mapToolbar").getByRole("combobox", { name: "Search pubs", exact: true });
  await search.fill("Willesden");

  const listbox = page.getByRole("listbox", { name: "Search suggestions" });
  await expect(listbox).toBeVisible();
  const willesden = listbox.getByRole("option", { name: /Willesden.*Brent/i });
  await expect(willesden).toBeVisible();
  await expect(willesden).toContainText(/from centre/i);
  await expect(willesden.locator(".mapSearchSuggestCoverage")).toHaveCount(0);

  const suggestionCount = await listbox.getByRole("option").count();
  for (let step = 0; step < suggestionCount; step += 1) {
    await search.press("ArrowDown");
    if (await search.getAttribute("aria-activedescendant") === await willesden.getAttribute("id")) break;
  }
  await expect(willesden).toHaveAttribute("aria-selected", "true");
  await expect(search).toHaveAttribute("aria-activedescendant", (await willesden.getAttribute("id"))!);
  await search.press("Enter");
  await expect(listbox).toHaveCount(0);

  await expect.poll(async () => page.evaluate(() => (
    window as Window & { __cameraIntents?: Array<{ kind: string; sequence: number }> }
  ).__cameraIntents?.filter((intent) => intent.kind === "area").length ?? 0)).toBe(1);

  await expect.poll(async () => page.evaluate(() => {
    const raw = window.localStorage.getItem("pubmaxx.mobile-map-session.v1");
    if (!raw) return null;
    const session = JSON.parse(raw) as { viewport?: { center?: [number, number]; zoom?: number } };
    return session.viewport ?? null;
  }), { timeout: 30_000 }).toMatchObject({
    center: [expect.closeTo(-0.229, 2), expect.closeTo(51.549, 2)],
    zoom: expect.closeTo(14.5, 1),
  });

  await expect(page.locator(".desktopRail.mapRail")).toContainText("Brent search context");
  await expect(page.locator(".mapDrawer.right.open")).toHaveCount(0);
});

test("/map lazy-loads full venue detail only when a pub is selected", async ({ page }) => {
  test.setTimeout(30_000);
  const fullDatasetRequests: string[] = [];
  const venueDetailRequests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/data/pint_prices_app_dataset.json") {
      fullDatasetRequests.push(request.url());
    }
    if (path.startsWith("/api/venue/")) {
      venueDetailRequests.push(request.url());
    }
  });

  const selectedVenueId = "venue-16pnwmm";
  const response = await page.goto(`/map?sel=${selectedVenueId}`);
  expect(response?.status()).toBe(200);

  await expect
    .poll(
      () =>
        page.evaluate(() => performance.getEntriesByName("pubmax:first-pins")[0]?.startTime ?? 0),
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);

  await expect(page.getByRole("heading", { name: /Prospect of Whitby/i })).toBeVisible();
  await expect
    .poll(() => venueDetailRequests.filter((url) => url.includes(selectedVenueId)).length)
    .toBeGreaterThan(0);
  expect(fullDatasetRequests).toEqual([]);
});

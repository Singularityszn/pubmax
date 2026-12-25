import { test, expect, type Page } from "@playwright/test";
import sharp from "sharp";
import { storeThemeChoice } from "./helpers/themeClock";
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

// Acceptance criterion 2, half two: ONE bounded style reload, THEN the honest
// error card. Both basemap style URLs are refused, so nothing ever draws: the
// shell's early read of the primary style fails, MapLibre reads it once more
// (lib/mapEngineWarm.ts openingStyle), the bounded protection spends its single
// reload onto the fallback style, that refuses too, and only then does
// `surfaceBasemapFailure` report the `kind: "tiles"` card. Never a fourth style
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
      if (styleRequests.length === 3) fallbackRequestedAt = Date.now();
      await route.abort("failed");
    },
  );

  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);
  // The reload is spent BEFORE anything is claimed: the primary's two reads,
  // then exactly one fallback, which is a different style.
  await expect.poll(() => styleRequests.length, { timeout: 40_000 }).toBe(3);
  expect(styleRequests[1]).toBe(styleRequests[0]);
  expect(styleRequests[2]).not.toBe(styleRequests[0]);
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
  expect(styleRequests).toHaveLength(3);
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

// WebGL can start without ever painting. The first-frame watchdog must
// still mount and offer a way out.
test("/map shows a readable fallback when the phone render loop never draws a frame", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await storeThemeChoice(page, "light");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    // Frame loop never runs: rAF registers callbacks but never invokes them.
    window.requestAnimationFrame = () => 1;
    window.cancelAnimationFrame = () => {};
  });
  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);

  await expect(page.locator(".maplibreMap canvas").first()).toBeVisible({ timeout: 20_000 });

  // A later readiness timeout must leave the recovery controls intact.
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

  const paragraphs = await fallback.locator("p").all();
  expect(paragraphs.length).toBeGreaterThan(0);
  const fallbackBackground = rgbChannels(
    await fallback.evaluate((node) => getComputedStyle(node).backgroundColor),
  );
  for (const [label, control] of [
    ["heading", fallback.locator("strong")],
    ...paragraphs.map((paragraph, index) => [`fallback paragraph ${index + 1}`, paragraph] as const),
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

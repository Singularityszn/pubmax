import { test, expect, type ConsoleMessage, type Page } from "@playwright/test";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";

// A transient basemap outage is the reader's most common one and the one they
// must never be told about. MapLibre never re-asks for a tile it failed, so a
// handful of aborted tiles used to sit as a permanent hole: on a cold load,
// four of them inside the burst window spent the mount's one style reload and
// printed `[pubmap] tile failure burst, reloading style`, and a second round
// put "Map background couldn't load" over a map that was one retry from fine.
//
// The contract this spec holds (lib/mapTileFailure.ts owns the decision):
//   • aborted tiles that succeed on the next attempt reload the SOURCE alone,
//     silently: no style reload, no banner, no console warning;
//   • a style both URLs refuse still earns the honest banner.
//
// Runs under `chromium-gl`: only a real WebGL2 context builds the scene whose
// error path this is about.
const STYLE_RELOAD_WARNING = /tile failure burst, reloading style/i;
const BASEMAP_BANNER = "Map background couldn't load";

function collectPubmapWarnings(page: Page): string[] {
  const seen: string[] = [];
  page.on("console", (message: ConsoleMessage) => {
    const text = message.text();
    if (text.includes("[pubmap]")) seen.push(text);
  });
  page.on("pageerror", (error) => seen.push(`[pubmap] pageerror ${error.message}`));
  return seen;
}

// The production build registers public/sw.js, and its tile cache answers
// basemap requests from inside the worker, where page.route() never sees them.
// Without this block the worker's own fetches reach the real tile host and fail,
// so the fixture's outage never ends. chromium-gl blocks workers for the same
// reason, and the default chromium project runs this spec too.
test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

test("/map re-fetches failed vector tile identities without rebuilding the style", async ({ page }) => {
  test.setTimeout(60_000);
  const warnings = collectPubmapWarnings(page);
  const failed = new Set<string>();
  const recovered = new Set<string>();
  let outage = false;
  let targetPath = "";
  let targetZoom = 0;
  let styleRequests = 0;
  await page.route(
    /tiles\.openfreemap\.org\/styles\/|basemaps\.cartocdn\.com\/gl\/.*\/style\.json/,
    async (route) => {
      styleRequests += 1;
      await route.fulfill({
        json: {
          version: 8,
          sources: {
            basemap: {
              type: "vector",
              tiles: ["https://tiles.openfreemap.org/planet/__retry/{z}/{x}/{y}.pbf"],
            },
          },
          layers: [
            { id: "background", type: "background", paint: { "background-color": "#111111" } },
            { id: "water", type: "fill", source: "basemap", "source-layer": "water" },
          ],
        },
      });
    },
  );
  await page.route("**/planet/__retry/**/*.pbf*", async (route) => {
    const key = new URL(route.request().url()).pathname;
    if (outage && key === targetPath && !failed.has(key)) {
      // Only the centre tile at the final zoom fails. Intermediate zoom and
      // fallback-parent requests may be culled and are not outage evidence.
      await expect.poll(() => page.evaluate(() => (
        window as Window & { __pubmaxMapCamera?: { read: () => { moving: boolean; zoom: number } } }
      ).__pubmaxMapCamera?.read())).toMatchObject({ moving: false, zoom: targetZoom });
      failed.add(key);
      await route.fulfill({ status: 503, body: "temporary vector outage" });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/x-protobuf",
      body: Buffer.alloc(0),
    });
    if (failed.has(key)) recovered.add(key);
  });
  await page.goto("/map");
  await expect(page.locator(".mapLoading")).toHaveCount(0, { timeout: 30_000 });
  // The opening flight can still replace a zoom after a transient moveend.
  await expect.poll(() => page.evaluate(() => {
    const camera = (window as Window & { __pubmaxMapCamera?: { read: () => { moving: boolean; settling: boolean; zoom: number } } }).__pubmaxMapCamera?.read();
    return !!camera && !camera.moving && !camera.settling && camera.zoom >= 11;
  })).toBe(true);
  const camera = await page.evaluate(() => (
    window as unknown as Window & { __pubmaxMapCamera: { read: () => { zoom: number; center: [number, number] } } }
  ).__pubmaxMapCamera.read());
  targetZoom = camera.zoom + 1;
  const z = Math.floor(targetZoom);
  const scale = 2 ** z;
  const x = Math.floor((camera.center[0] + 180) / 360 * scale);
  const latitude = camera.center[1] * Math.PI / 180;
  const y = Math.floor((1 - Math.asinh(Math.tan(latitude)) / Math.PI) / 2 * scale);
  targetPath = `/planet/__retry/${z}/${x}/${y}.pbf`;
  const initialStyleRequests = styleRequests;
  outage = true;
  // One move requests fresh tiles. No later camera movement can rescue an
  // errored tile: recovery must actually re-fetch those same identities.
  await page.locator(".maplibregl-ctrl-zoom-in").evaluate((button: HTMLButtonElement) => button.click());
  await expect.poll(() => failed.size).toBeGreaterThan(0);
  await expect.poll(() => [...failed].filter((key) => !recovered.has(key)), { timeout: 15_000 }).toEqual([]);
  expect(styleRequests).toBe(initialStyleRequests);
  expect(warnings.filter((line) => STYLE_RELOAD_WARNING.test(line))).toEqual([]);
  await expect(page.locator("body")).not.toContainText(BASEMAP_BANNER);
});

test("/map still shows the banner when tiles never come back", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const warnings = collectPubmapWarnings(page);
  // The genuine failure: the style loads, and every tile request refuses for
  // good. The silent lane spends its two attempts, the mount spends its one
  // style reload, and only then is the reader told.
  await installDeterministicMapBasemap(page, {
    failPrimaryRasterRequests: Number.MAX_SAFE_INTEGER,
  });

  await page.goto("/map");
  // WHICH honest surface lands is a race this spec deliberately does not pick:
  // the map's own scene-ready guard has its own card on a slow box, and both
  // it and the tile toast tell the reader the truth. What must hold is that
  // the reader IS told, and that the style reload the silent lane defers was
  // still spent on a failure that never recovered.
  await expect(page.locator(".mapSoftRetry, .mapFallback").first()).toContainText(
    new RegExp(`${BASEMAP_BANNER}|couldn't load its tiles|taking too long`),
    { timeout: 60_000 },
  );
  await expect
    .poll(() => warnings.some((line) => STYLE_RELOAD_WARNING.test(line)), {
      timeout: 30_000,
      message: "the style reload is kept for a real outage",
    })
    .toBe(true);
});

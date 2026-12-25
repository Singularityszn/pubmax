import { expect, test, type Page } from "@playwright/test";

import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";

// THE OPENING PRICES BEFORE THE MAP ENGINE (lib/mapOpeningPreview.ts).
//
// The prerendered /map document draws the discs a cold first visit's first
// frame will draw, and stands down when the engine reveals its own. These hold
// the document's discs to the engine's: the same clusters at the same places,
// shown from the first paint, gone from the reveal, and never shown on a visit
// whose first frame is not the one they were drawn for.

type Disc = { id: number; x: number; y: number };
type Reveal = { discs: Disc[]; painted: Disc[]; donuts: { x: number; y: number }[]; moved: boolean };
type Handoff = { loadingFrameUp: boolean; ground: { left: number; top: number; right: number; bottom: number } | null };

/** A cold first visit: the project's browser state, minus nothing it needs. */
async function coldFirstVisit(page: Page) {
  await installDeterministicMapBasemap(page);
  await page.addInitScript(() => {
    const target = window as Window & { __reveal?: unknown; __handoff?: Handoff | null; __groundSeen?: Handoff["ground"] };
    target.__reveal = null;
    target.__handoff = null;
    target.__groundSeen = null;
    // What was on screen at the handoff: whether the map's loading frame still
    // covered the canvas, and where the basemap picture lay while it showed.
    new MutationObserver(() => {
      const state = document.documentElement.dataset.mapPreview;
      const picture = [...document.querySelectorAll<HTMLElement>(".mapOpeningGroundPicture")]
        .find((el) => el.getClientRects().length > 0);
      const ground = document.querySelector<HTMLElement>(".mapOpeningGround");
      if (state === "on" && picture && ground && getComputedStyle(ground).display !== "none") {
        const r = picture.getBoundingClientRect();
        target.__groundSeen = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      }
      if (state === "done" && !target.__handoff) {
        // Read both renderers in the handoff task. The preview follows the
        // arrival turn, so its positions must come from this same camera.
        const discs = [...document.querySelectorAll<HTMLElement>(".mapOpeningPreviewDisc")].map((el) => {
          const r = el.getBoundingClientRect();
          return { id: Number(el.dataset.clusterId), x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        const probe = (window as Window & {
          __pubmaxPaintedMapTapPoints?: { frame: () => { kind: string; id: string; x: number; y: number }[] };
        }).__pubmaxPaintedMapTapPoints;
        const painted = (probe?.frame() ?? [])
          .filter((p) => p.kind === "cluster")
          .map((p) => ({ id: Number(p.id), x: p.x, y: p.y }));
        const donuts = [...document.querySelectorAll<HTMLElement>(".donut-cluster-marker")].map((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        const moved = performance.getEntriesByName("pubmax:camera-intent:arrival").length > 0;
        target.__reveal = { discs, painted, donuts, moved };
        target.__handoff = {
          // Early MapLibre prices can hide the frame before React unmounts it.
          loadingFrameUp: document.querySelector(".mapLoading")?.checkVisibility({
            opacityProperty: true, visibilityProperty: true,
          }) ?? false,
          ground: target.__groundSeen ?? null,
        };
      }
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-map-preview"] });
  });
}

async function readReveal(page: Page): Promise<Reveal> {
  await page.waitForFunction(() => (window as Window & { __reveal?: unknown }).__reveal, null, {
    timeout: 60_000,
  });
  return page.evaluate(() => (window as unknown as { __reveal: Reveal }).__reveal);
}

test.describe("the document's opening prices", () => {

  test("ship in the prerendered /map document, with no script of their own", async ({ request }) => {
    const html = await (await request.get("/map")).text();
    expect(html).toContain('class="mapOpeningPreview"');
    expect(html).toMatch(/elementtiming="map-first-price"[^>]*>£\d/);
    // The pre-paint gate is the shared theme-init block, not a new script.
    expect(html).toContain("pubmax:first-pins-seen:v1");
  });

  test("show from the first paint on a phone and hand over to the engine's discs in place", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await coldFirstVisit(page);
    // This journey exercises the matching eager-cell handoff. Let the wider
    // index arrive afterwards, rather than race a different set of clusters
    // against the picture drawn for that cell.
    const expansion = Promise.withResolvers<void>();
    await page.route("**/data/venues_slim.manifest.json*", async (route) => {
      await expansion.promise;
      await route.continue();
    });
    let reveal: Reveal;
    try {
      await page.goto("/map");
      await expect(page.locator("html")).toHaveAttribute("data-map-preview", /on|done/);
      reveal = await readReveal(page);
    } finally {
      expansion.resolve();
    }

    // Every disc the engine painted on screen is a disc the document drew, at
    // the same place, sampled together when the loading frame leaves.
    expect(reveal.painted.length).toBeGreaterThan(0);
    for (const painted of reveal.painted) {
      const twin = reveal.discs.find((disc) => disc.id === painted.id);
      expect(twin, `cluster ${painted.id}`).toBeDefined();
      expect(Math.abs(twin!.x - painted.x), `x of ${painted.id}`).toBeLessThan(1.5);
      expect(Math.abs(twin!.y - painted.y), `y of ${painted.id}`).toBeLessThan(1.5);
    }
    // The other direction, that the document draws no disc the engine would
    // not, is not read off this probe: it reports only marks a tap could reach,
    // so a disc behind the chrome is missing from it. That half is the frame
    // check's (frameMatchesPreview, __tests__/mapOpeningPreview.test.ts): the
    // preview stands down before the reveal if the engine's discs differ.

    // The preview has stood down, and the handoff was the reveal: no earlier
    // (a resize is not a camera move), and in the frame the loading frame
    // lifted off the canvas rather than while it still covered it.
    await expect(page.locator("html")).toHaveAttribute("data-map-preview", "done");
    await expect(page.locator(".mapOpeningPreview")).toBeHidden();
    await expect(page.locator(".mapOpeningGround")).toBeHidden();
    const [done, visible] = await page.evaluate(() => [
      performance.getEntriesByName("pubmax:opening-preview-done")[0]?.startTime ?? null,
      performance.getEntriesByName("pubmax:pins-visible")[0]?.startTime ?? null,
    ]);
    expect(done).not.toBeNull();
    expect(done!).toBeGreaterThanOrEqual(visible! - 1);
    const handoff = await page.evaluate(() => (window as unknown as { __handoff: Handoff | null }).__handoff);
    expect(handoff?.loadingFrameUp, "the loading frame still covered the canvas at the handoff").toBe(false);
    // The basemap picture under the discs reached past every edge of the
    // screen while it showed, so no edge of it was ever on screen.
    expect(handoff?.ground, "the basemap picture never showed").not.toBeNull();
    expect(handoff!.ground!.left).toBeLessThanOrEqual(0);
    expect(handoff!.ground!.top).toBeLessThanOrEqual(0);
    expect(handoff!.ground!.right).toBeGreaterThanOrEqual(390);
    expect(handoff!.ground!.bottom).toBeGreaterThanOrEqual(844);
  });

  test("stand down on a desktop no later than the engine's reveal, aligned if the camera has not moved", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await coldFirstVisit(page);
    await page.goto("/map");
    const reveal = await readReveal(page);
    await expect(page.locator("html")).toHaveAttribute("data-map-preview", "done");
    const marks = await page.evaluate(() => ({
      done: performance.getEntriesByName("pubmax:opening-preview-done")[0]?.startTime ?? null,
      visible: performance.getEntriesByName("pubmax:pins-visible")[0]?.startTime ?? null,
      arrival: performance.getEntriesByName("pubmax:camera-intent:arrival")[0]?.startTime ?? null,
    }));
    expect(marks.done).not.toBeNull();
    // At the reveal, or before it if the arrival turn ran first; never while
    // the loading frame still covered the canvas.
    const handoff = await page.evaluate(() => (window as unknown as { __handoff: Handoff | null }).__handoff);
    if (marks.done! > marks.visible! + 1) expect(handoff?.loadingFrameUp).toBe(false);
    // The wide picture of the streets reached past every edge of the map,
    // which starts where the list beside it ends (30vw of 1440).
    expect(handoff?.ground, "the basemap picture never showed").not.toBeNull();
    expect(handoff!.ground!.left).toBeLessThanOrEqual(432);
    expect(handoff!.ground!.top).toBeLessThanOrEqual(0);
    expect(handoff!.ground!.right).toBeGreaterThanOrEqual(1440);
    expect(handoff!.ground!.bottom).toBeGreaterThanOrEqual(900);
    // Where the camera was still the opening one at the reveal, the desktop's
    // own discs stand where the document's stood.
    if (!reveal.moved && (marks.arrival === null || marks.arrival > marks.visible!)) {
      for (const donut of reveal.donuts) {
        const twin = reveal.discs.find(
          // A DOM marker is placed on whole pixels, the document's disc is not.
          (disc) => Math.abs(disc.x - donut.x) < 2.5 && Math.abs(disc.y - donut.y) < 2.5,
        );
        expect(twin, `donut at ${donut.x},${donut.y}`).toBeDefined();
      }
    }
  });

  test("show again on a return phone visit, but not once a saved filter changes the map", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installDeterministicMapBasemap(page);
    const opensOnLondon = () => page.evaluate(() => window.localStorage.getItem("pubmax:map-opens-on-london:v1"));
    const pinsPainted = () => page.waitForFunction(() => performance.getEntriesByName("pubmax:priced-pin-painted").length > 0);
    await page.goto("/map");
    await pinsPainted();
    await expect.poll(opensOnLondon).toBe("1");

    // The app is held back, so only the document can show this price.
    const app = Promise.withResolvers<void>();
    await page.route("**/_next/static/chunks/**", async (route) => {
      if (route.request().resourceType() === "script") await app.promise;
      await route.continue();
    });
    try {
      await page.goto("/map", { waitUntil: "commit" });
      await expect(page.locator(".mapEarlyFigure").first()).toBeVisible();
      await expect(page.locator(".mapEarlyFigure").first()).toHaveText(/^£\d/);
    } finally {
      app.resolve();
    }
    await pinsPainted();
    await expect(page.locator("html")).toHaveAttribute("data-map-preview", "done");

    await page.goto("/map?lastOrders=1");
    await expect.poll(opensOnLondon).toBeNull();
    await page.goto("/map");
    await expect(page.locator(".mapOpeningPreview")).toBeHidden();
    expect(await page.locator("html").getAttribute("data-map-preview")).toBeNull();
  });

  test("show the last map on a return desktop visit until the live map has drawn", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installDeterministicMapBasemap(page);
    await page.goto("/map");
    await page.waitForFunction(() => localStorage.getItem("pubmax:last-map-picture:v1") !== null);

    const app = Promise.withResolvers<void>();
    await page.route("**/_next/static/chunks/**", async (route) => {
      if (route.request().resourceType() === "script") await app.promise;
      await route.continue();
    });
    try {
      await page.goto("/map", { waitUntil: "commit" });
      await expect(page.locator(".mapLastPicture img")).toBeVisible();
    } finally {
      app.resolve();
    }
    await expect(page.locator("html")).toHaveAttribute("data-map-preview", "done");
    await expect(page.locator(".mapLastPicture")).toBeHidden();
    await expect(page.locator(".maplibregl-canvas")).toBeVisible();
  });

  test("opens a London pub before the app loads and keeps its Prices tab when the app takes over", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installDeterministicMapBasemap(page);
    const app = Promise.withResolvers<void>();
    await page.route("**/_next/static/chunks/**", async (route) => {
      if (route.request().resourceType() === "script") await app.promise;
      await route.continue();
    });
    const pin = page.locator(".mapEarlyButton").first();
    const panel = page.locator(".mapEarlyDetail:popover-open");
    let id: string | null = null;
    try {
      await page.goto("/map/london", { waitUntil: "commit" });
      await expect(pin).toBeVisible();
      id = await pin.getAttribute("data-venue-id");
      const figure = await pin.locator(".mapEarlyFigure").innerText();
      await pin.click();
      await expect(panel.getByRole("tab")).toHaveCount(4);
      await panel.getByRole("tab", { name: "Prices" }).click();
      await expect(panel.getByRole("tabpanel", { name: "Prices" })).toContainText(figure);
    } finally {
      app.resolve();
    }
    await expect(page.locator(`.venueInspector[data-venue-id="${id}"]`).filter({ visible: true }))
      .toHaveAttribute("data-venue-tab", "pints");
    await expect(panel).toHaveCount(0);
  });

  test("show the early prices on a shared pub link, then give that pub its sheet", async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installDeterministicMapBasemap(page);
    const html = await (await request.get("/map")).text();
    const shared = /class="mapEarlyButton" data-venue-id="([^"]+)"/.exec(html)?.[1];
    expect(shared, "the /map document carries early price buttons").toBeTruthy();
    await page.goto(`/map?sel=${shared}`);
    await expect(page.locator(".mapEarlyButton").first()).toBeVisible();
    await expect(page.locator(`.venueInspector[data-venue-id="${shared}"]`).filter({ visible: true })).toBeVisible({ timeout: 25_000 });
    await expect(page.locator(".mapEarly")).toBeHidden();
  });

  test("never show for a link that names another view", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installDeterministicMapBasemap(page);
    await page.goto("/map?lens=wine");
    await expect(page.locator(".mapOpeningPreview")).toBeHidden();
    expect(await page.locator("html").getAttribute("data-map-preview")).toBeNull();
  });

});

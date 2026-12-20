import { expectMapToolbarReady } from "./helpers/mapToolbar";
import { expectLayoutSettled } from "./helpers/layoutSettled";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { GESTURE_CAMERA_HOLD_MS } from "../lib/mapGestureGuard";
import recordedSohoWalk from "./fixtures/soho-walk-route.json";
// A real short Soho walk reproduced with the saved-plan map link.
const STOP_IDS = ["venue-7tarkc", "venue-122cuu1", "venue-s2ppfm"];

test("a road response after a drag waits for Show whole walk before reframing", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  let releaseRoad = () => {};
  let holdRoad = false;
  let warmRoadDelivered = false;
  let requested = false;
  const roadGate = new Promise<void>(resolve => { releaseRoad = resolve; });
  page.on("close", releaseRoad);
  await page.route("**/api/walk-route?**", async route => {
    expect(new URL(route.request().url()).searchParams.get("stops"))
      .toBe("-0.134383,51.5113;-0.135402,51.5108;-0.135301,51.5106");
    if (holdRoad) {
      requested = true;
      await roadGate;
    }
    if (!page.isClosed()) await route.fulfill({ json: recordedSohoWalk });
    if (!holdRoad) warmRoadDelivered = true;
  });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-theme", "light");
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax-tour-v2-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
  const view = () => page.evaluate(() => {
    const probe = (window as typeof window & {
      __pubmaxMapCamera: {
        read(): { moving: boolean; settling: boolean; zoom: number; bearing: number; pitch: number; center: [number, number] };
        project(point: [number, number]): { x: number; y: number };
      };
    }).__pubmaxMapCamera;
    return { ...probe.read(), anchor: probe.project([-0.134383, 51.5113]),
      bend: probe.project([-0.134847, 51.510781]) };
  });
  try {
    await page.goto(`/map?mode=build&pubs=${STOP_IDS.join(",")}`);
    await expect(page.locator(".mapCanvasWrap[data-route-stops]")).toHaveAttribute("data-route-stops", "3", { timeout: 60_000 });
    await expect(page.locator(".mapLoading")).toHaveCount(0, { timeout: 60_000 });
    await expect.poll(() => warmRoadDelivered).toBe(true);
    await expect.poll(async () => { const state = await view(); return !state.moving && !state.settling; }).toBe(true);
    // Paint the map and load its editor before holding any response. Hiding
    // then remapping the same saved stops starts a fresh request through the
    // public UI, so startup cannot consume its eight-second routing timeout.
    await page.getByRole("button", { name: "Edit stops", exact: true }).click();
    await page.getByRole("button", { name: "Hide line", exact: true }).click();
    await expect(page.locator(".mapCanvasWrap[data-route-stops]")).toHaveAttribute("data-route-stops", "0");
    const mapRoute = page.getByRole("button", { name: "Map route", exact: true });
    await expect(mapRoute).toBeVisible();
    holdRoad = true;
    await mapRoute.click();
    await page.getByRole("button", { name: "Close and return to the London map", exact: true }).click();
    await expect.poll(() => requested).toBe(true);
    await expect(page.locator(".mapCanvasWrap[data-route-stops]")).toHaveAttribute("data-route-stops", "3");
    await expect.poll(async () => { const state = await view(); return !state.moving && !state.settling; }).toBe(true);
    const before = await view();
    await page.mouse.move(640, 500);
    await page.mouse.down();
    await page.mouse.move(780, 500, { steps: 12 });
    await expect.poll(async () => Math.abs((await view()).anchor.x - before.anchor.x)).toBeGreaterThan(80);
    await page.mouse.up();
    await expect.poll(async () => { const state = await view(); return !state.moving && !state.settling; }).toBe(true);
    const dragged = await view();
    // Release beyond the generic gesture hold: that hold alone must not make
    // this test pass when a late road response steals the reader's view.
    await page.waitForTimeout(GESTURE_CAMERA_HOLD_MS + 100);
    await page.setViewportSize({ width: 1100, height: 900 });
    await expectLayoutSettled(page.locator(".mapCanvasWrap .maplibregl-canvas"));
    await expect.poll(async () => { const state = await view(); return !state.moving && !state.settling; }).toBe(true);
    const held = await view();
    expect(held.zoom).toBeCloseTo(dragged.zoom, 6);
    expect(held.center[0]).toBeCloseTo(dragged.center[0], 6);
    expect(held.center[1]).toBeCloseTo(dragged.center[1], 6);
    const responseReady = page.waitForResponse(response => response.url().includes("/api/walk-route?") && response.ok());
    releaseRoad();
    await (await responseReady).finished();
    const routeColour = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d")!;
      context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--route-line").trim();
      context.fillRect(0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
    });
    expect(routeColour[0]).toBeGreaterThan(routeColour[1]! + 50);
    await expect.poll(async () => {
      const { bend } = await view();
      const frame = await page.screenshot({ scale: "css" });
      const { data } = await sharp(frame).extract({ left: Math.round(bend.x) - 3,
        top: Math.round(bend.y) - 3, width: 7, height: 7 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      let matches = 0;
      for (let i = 0; i < data.length; i += 3) {
        if (routeColour.every((channel, index) => Math.abs(data[i + index]! - channel) < 35)) matches += 1;
      }
      return matches;
    }).toBeGreaterThan(2);
    for (let frame = 0; frame < 5; frame += 1) {
      const after = await view();
      expect(Math.hypot(after.anchor.x - held.anchor.x, after.anchor.y - held.anchor.y)).toBeLessThan(1);
      expect(after.zoom).toBeCloseTo(held.zoom, 6);
      expect(after.bearing).toBeCloseTo(held.bearing, 6);
      expect(after.pitch).toBeCloseTo(held.pitch, 6);
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    }
    await page.screenshot({ path: testInfo.outputPath("late-road-preserves-drag.png") });
    await page.getByRole("button", { name: "Show whole walk", exact: true }).click();
    await expect.poll(async () => Math.abs((await view()).anchor.x - held.anchor.x)).toBeGreaterThan(40);
    await expect.poll(() => page.evaluate(road => {
      const probe = (window as typeof window & {
        __pubmaxMapCamera: {
          read(): { moving: boolean; settling: boolean };
          project(point: [number, number]): { x: number; y: number };
        };
      }).__pubmaxMapCamera;
      const state = probe.read();
      return !state.moving && !state.settling && road.every(coordinate => {
        const point = probe.project(coordinate);
        return point.x >= 18 && point.x <= innerWidth - 18
          && point.y >= 300 && point.y <= innerHeight - 180;
      });
    }, recordedSohoWalk.line.features[0]!.geometry.coordinates as [number, number][])).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("late-road-explicit-recenter.png") });
  } finally {
    releaseRoad();
  }
});

test("a late road response preserves an explicit area search and its resized view", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
  let holdRoad = false;
  let requested = false;
  let warmRoadDelivered = false;
  let releaseRoad = () => {};
  const roadGate = new Promise<void>(resolve => { releaseRoad = resolve; });
  page.on("close", releaseRoad);
  await page.route("**/api/walk-route?**", async route => {
    if (holdRoad) {
      requested = true;
      await roadGate;
    }
    if (!page.isClosed()) await route.fulfill({ json: recordedSohoWalk });
    if (!holdRoad) warmRoadDelivered = true;
  });
  const view = () => page.evaluate(() => (window as typeof window & {
    __pubmaxMapCamera: { read(): { moving: boolean; settling: boolean; zoom: number; bearing: number; pitch: number; center: [number, number] } };
  }).__pubmaxMapCamera.read());
  try {
    await page.goto(`/map?mode=build&pubs=${STOP_IDS.join(",")}`);
    await expect(page.locator(".mapLoading")).toHaveCount(0, { timeout: 60_000 });
    await expect.poll(() => warmRoadDelivered).toBe(true);
    await expectMapToolbarReady(page);
    await page.getByRole("button", { name: "Edit stops", exact: true }).click();
    await page.getByRole("button", { name: "Hide line", exact: true }).click();
    await expect(page.locator(".mapCanvasWrap[data-route-stops]")).toHaveAttribute("data-route-stops", "0");
    holdRoad = true;
    await page.getByRole("button", { name: "Map route", exact: true }).click();
    await page.getByRole("button", { name: "Close and return to the London map", exact: true }).click();
    await expect.poll(() => requested).toBe(true);
    await expect.poll(async () => { const state = await view(); return !state.moving && !state.settling; }).toBe(true);
    const walk = await view();
    await page.locator(".mapToolbar").getByRole("combobox", { name: "Search pubs" }).fill("White");
    await page.getByRole("group", { name: "Areas", exact: true })
      .getByRole("option", { name: "Whitechapel Tower Hamlets", exact: true }).click();
    await expect.poll(async () => Math.abs((await view()).center[0] - walk.center[0])).toBeGreaterThan(0.01);
    await expect.poll(async () => { const state = await view(); return !state.moving && !state.settling; }).toBe(true);
    const chosen = await view();
    const responseReady = page.waitForResponse(response => response.url().includes("/api/walk-route?") && response.ok());
    releaseRoad();
    await (await responseReady).finished();
    for (let frame = 0; frame < 5; frame += 1) {
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
      const after = await view();
      expect(after.center[0]).toBeCloseTo(chosen.center[0], 6);
      expect(after.center[1]).toBeCloseTo(chosen.center[1], 6);
      expect(after.zoom).toBeCloseTo(chosen.zoom, 6);
      expect(after.bearing).toBeCloseTo(chosen.bearing, 6);
      expect(after.pitch).toBeCloseTo(chosen.pitch, 6);
    }
    await page.setViewportSize({ width: 1100, height: 900 });
    await expectLayoutSettled(page.locator(".mapCanvasWrap .maplibregl-canvas"));
    const resized = await view();
    expect(resized.center[0]).toBeCloseTo(chosen.center[0], 6);
    expect(resized.center[1]).toBeCloseTo(chosen.center[1], 6);
    expect(resized.zoom).toBeCloseTo(chosen.zoom, 6);
    await expect(page.locator(".mapCanvasWrap[data-route-stops]")).toHaveAttribute("data-route-stops", "3");
    await page.getByRole("button", { name: "Show whole walk", exact: true }).click();
    await expect.poll(async () => Math.abs((await view()).center[0] - chosen.center[0])).toBeGreaterThan(0.01);
  } finally {
    releaseRoad();
  }
});

// The Dolphin Tavern and The Enterprise stand 17 m apart. Princess Louise is 415 m away.
const HOLBORN_STOP_IDS = ["venue-12ino21", "venue-1xu6lap", "venue-4xlgb0"];
type RouteDisc = { id: string; x: number; y: number };
// A crawl disc has a 16 px radius and a 2.5 px stroke outside it.
const CRAWL_DISC_WIDTH = 37;

async function openHolbornCrawl(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-theme", "light");
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax-tour-v2-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
  await page.goto(`/map?mode=build&pubs=${HOLBORN_STOP_IDS.join(",")}`);
  await expect(page.locator(".mapCanvasWrap[data-route-stops]")).toHaveAttribute("data-route-stops", "3", { timeout: 60_000 });
  const discs = () => page.evaluate(() => {
    const win = window as typeof window & {
      __pubmaxMapCamera?: { read(): { moving: boolean; settling: boolean } };
      __pubmaxPaintedRouteTapPoints?: () => RouteDisc[];
    };
    const camera = win.__pubmaxMapCamera?.read();
    if (!camera || camera.moving || camera.settling) return null;
    return win.__pubmaxPaintedRouteTapPoints?.() ?? null;
  });
  let fitted: RouteDisc[] = [];
  await expect.poll(async () => { fitted = (await discs()) ?? []; return fitted.map((disc) => disc.id).sort(); }, { timeout: 30_000 })
    .toEqual(["venue-12ino21", "venue-4xlgb0"]);
  return { discs, fitted };
}

function overlapping(painted: RouteDisc[]) {
  return painted.flatMap((left, index) => painted.slice(index + 1)
    .filter((right) => Math.hypot(left.x - right.x, left.y - right.y) < CRAWL_DISC_WIDTH)
    .map((right) => `${left.id}+${right.id}`));
}

test("close stops share one disc at the fitted zoom, and it opens the first stop", async ({ page }) => {
  const { fitted } = await openHolbornCrawl(page);
  expect(overlapping(fitted)).toEqual([]);
  const shared = fitted.find((disc) => disc.id === "venue-12ino21")!;
  await page.mouse.click(shared.x, shared.y);
  await expect(page).toHaveURL(/sel=venue-12ino21/);
});

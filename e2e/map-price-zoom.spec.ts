import { expect, test } from "@playwright/test";

import type { PaintedMapTapPoint } from "@/components/map/canvas/paintedPinProbe";
import { readCamera, type CameraReading } from "./helpers/mapCameraProbe";
import { storeThemeChoice } from "./helpers/themeClock";

type ZoomProbeWindow = Window & {
  __pubmaxMapCamera?: { read: () => CameraReading };
  __pubmaxPaintedMapTapPoints?: { frame: () => PaintedMapTapPoint[] };
  priceFrames?: Array<{ zoom: number; priced: boolean; moving: boolean }>;
};

test.use({ storageState: { cookies: [], origins: [] } });

test("London prices stay visible as zoom replaces clusters with pub pins", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await storeThemeChoice(page, "light");
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  await page.goto("/map");

  await expect.poll(() => page.evaluate(() => {
    const map = window as ZoomProbeWindow;
    const camera = map.__pubmaxMapCamera?.read();
    return camera && !camera.moving && !camera.settling &&
      map.__pubmaxPaintedMapTapPoints?.frame().some((mark) => mark.kind === "cluster" && mark.priceGbp);
  }), { timeout: 20_000 }).toBe(true);

  const canvas = page.locator(".maplibregl-canvas");
  await canvas.hover();
  const opening = await readCamera(page);
  await page.mouse.wheel(0, -700);
  await expect.poll(async () => {
    const camera = await readCamera(page);
    return !camera.moving && camera.zoom > opening.zoom;
  }).toBe(true);

  const zoomIn = page.getByRole("button", { name: "Zoom in", exact: true });
  await zoomIn.click();
  await expect.poll(async () => {
    const camera = await readCamera(page);
    return !camera.moving && camera.zoom >= 13 && camera.zoom < 14;
  }).toBe(true);

  await page.evaluate(() => {
    const map = window as ZoomProbeWindow;
    const frames: NonNullable<ZoomProbeWindow["priceFrames"]> = [];
    map.priceFrames = frames;
    const sample = () => {
      const camera = map.__pubmaxMapCamera!.read();
      if (camera.zoom >= 14) {
        const priced = map.__pubmaxPaintedMapTapPoints!.frame().some((mark) => mark.priceGbp);
        frames.push({ zoom: camera.zoom, priced, moving: camera.moving });
        if (!camera.moving) return;
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await zoomIn.click();
  await expect.poll(() => page.evaluate(() =>
    (window as ZoomProbeWindow).priceFrames?.at(-1)?.moving,
  )).toBe(false);
  const frames = await page.evaluate(() => (window as ZoomProbeWindow).priceFrames ?? []);
  expect(frames.filter((frame) => !frame.priced), "unpriced frames as clusters split").toEqual([]);

  await expect.poll(() => page.evaluate(() =>
    (window as ZoomProbeWindow).__pubmaxPaintedMapTapPoints?.frame()
      .some((mark) => mark.kind === "pin" && mark.priceGbp),
  )).toBe(true);
});

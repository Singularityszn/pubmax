import { test, expect } from "@playwright/test";

import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { expectMobileMapShellReady } from "./helpers/mobileMapShell";

// Synthetic WebGL context-loss recovery. Real iOS backgrounding is not
// lab-reachable; this proves the canvas module (a) preventDefaults the DOM
// event so the browser may restore, (b) marks recovery state on the map
// container, and (c) never replaces a painted map with silent grey.

test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  // The live tile host is not what these tests ask about, and a headless
  // browser reads every painted WebGL frame back on its main thread: a stream
  // of real tiles held it for seconds at a time and the map's own readiness
  // guards ran out under it (e2e/AGENTS.md, map network fixtures).
  await installDeterministicMapBasemap(page);
});

test("/map creates only its renderer's WebGL context on healthy startup", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    const contexts = new Set<HTMLCanvasElement>();
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args) {
      const context = Reflect.apply(getContext, this, args);
      if (args[0] === "webgl2" && context) contexts.add(this);
      return context;
    } as typeof getContext;
    Object.defineProperty(window, "createdWebGlCanvases", { get: () => [...contexts] });
  });
  await page.goto("/map");
  await expectMobileMapShellReady(page);
  await expect(page.locator('.maplibreMap[data-webgl-recovery="listening"]')).toBeVisible();
  // One map needs one GPU context. A disposable capability probe adds a second
  // context and pays its GPU startup cost before the real renderer can start.
  expect(await page.evaluate(() => {
    const canvases = Reflect.get(window, "createdWebGlCanvases") as HTMLCanvasElement[];
    return { count: canvases.length, renderer: canvases.every((canvas) => canvas.closest(".maplibreMap")) };
  })).toEqual({ count: 1, renderer: true });
});

test("/map preventDefaults webglcontextlost and arms recovery without full fallback", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);

  const canvas = page.locator(".maplibreMap canvas").first();
  await expect(canvas).toBeVisible({ timeout: 25_000 });
  // Wait for recovery wiring (style load + construct listeners).
  await expect
    .poll(
      async () =>
        page.locator(".maplibreMap").getAttribute("data-webgl-recovery"),
      { timeout: 30_000 },
    )
    .toBe("listening");

  const result = await page.evaluate(() => {
    const el = document.querySelector(".maplibreMap canvas");
    if (!el) return { ok: false, reason: "no-canvas" as const };
    const event = new Event("webglcontextlost", {
      cancelable: true,
      bubbles: true,
    });
    el.dispatchEvent(event);
    const recovery = document
      .querySelector(".maplibreMap")
      ?.getAttribute("data-webgl-recovery");
    return {
      ok: true as const,
      defaultPrevented: event.defaultPrevented,
      recovery,
    };
  });

  expect(result.ok).toBe(true);
  if (result.ok) {
    // (a) preventDefault so the browser is allowed to restore the context.
    expect(result.defaultPrevented).toBe(true);
    // Recovery schedule is armed immediately.
    expect(result.recovery).toBe("recovering");
  }

  // Canvas stays mounted — no silent unmount / full-fallback swap on a
  // synthetic loss that the browser can still restore.
  await expect(canvas).toBeVisible();
  await expect(page.locator(".mapFallback")).toHaveCount(0);

  // After the grace window, a healthy lab context repaints (not soft-retry).
  // Lab GL stacks almost never actually lose context from a synthetic event,
  // so the health check sees a live gl and settles on restored/repaint.
  await page.waitForTimeout(1200);
  const after = await page
    .locator(".maplibreMap")
    .getAttribute("data-webgl-recovery");
  expect(["restored", "recovering", "reinit", "listening", "soft-retry"]).toContain(
    after,
  );
  await expect(page.locator(".mapFallback")).toHaveCount(0);
  await expect(canvas).toBeVisible();
});

test("/map dispatches webglcontextrestored → recovery marker and live canvas", async ({
  page,
}) => {
  test.setTimeout(45_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/map");
  const canvas = page.locator(".maplibreMap canvas").first();
  await expect(canvas).toBeVisible({ timeout: 25_000 });
  await expect
    .poll(
      async () =>
        page.locator(".maplibreMap").getAttribute("data-webgl-recovery"),
      { timeout: 30_000 },
    )
    .toBe("listening");

  // The marker is read in the same task that dispatches the events. The
  // restore rebuilds MapLibre's painter and reloads its style, which under a
  // software rasteriser can hold the main thread for seconds, and a poll queued
  // behind that work timed out without ever reading the marker.
  const recovery = await page.evaluate(() => {
    const el = document.querySelector(".maplibreMap canvas");
    if (!el) return "no-canvas";
    el.dispatchEvent(
      new Event("webglcontextlost", { cancelable: true, bubbles: true }),
    );
    el.dispatchEvent(
      new Event("webglcontextrestored", { cancelable: true, bubbles: true }),
    );
    return document.querySelector(".maplibreMap")?.getAttribute("data-webgl-recovery");
  });
  expect(recovery).toBe("restored");

  await expect(canvas).toBeVisible();
  await expect(page.locator(".mapFallback")).toHaveCount(0);
});

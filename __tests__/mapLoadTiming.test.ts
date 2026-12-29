// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureResult } from "posthog-js";

import {
  MAP_LOAD_TIMING_EVENT,
  type MapLoadTimingProps,
} from "@/lib/mapLoadTimingEvent";

const posthogState = vi.hoisted(() => ({
  captures: [] as Array<[string, Record<string, unknown>, unknown]>,
  optedOut: true,
}));

vi.mock("@/lib/analyticsStartup", () => ({
  afterAnalyticsStartup: (callback: () => void) => {
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) callback(); });
    return () => { cancelled = true; };
  },
}));
vi.mock("posthog-js/dist/module.slim", () => ({
  get default() {
    return {
    set_config: (config: Record<string, unknown>) => { posthogState.optedOut = config.capture_pageleave !== true; },
    capture: (name: string, properties: Record<string, unknown>, options?: unknown) => {
      if (!posthogState.optedOut) posthogState.captures.push([name, properties, options]);
    },
    get_distinct_id: () => "$posthog_cookieless",
    init: () => undefined,
    opt_in_capturing: () => { posthogState.optedOut = false; },
    opt_out_capturing: () => { posthogState.optedOut = true; },
    reset: () => undefined,
    };
  },
}));

const ANON = "$posthog_cookieless";
const UUID = "018f47a2-8e71-7a7a-9f18-8b953d45b2da";

const PAINTED: MapLoadTimingProps = {
  outcome: "painted",
  surface: "/map",
  landed_on_map: true,
  mount_ms: 410,
  elapsed_ms: 2_350,
  nav_type: "navigate",
  sw_controlled: false,
  returning_visit: false,
  hidden_before_pins: false,
  device_class: "phone",
  mobile: true,
  viewport_width: 390,
  viewport_height: 844,
  effective_type: "4g",
  venue_count: 812,
  map_constructed_ms: 900,
  scene_built_ms: 1_700,
  first_pins_ms: 1_200,
  pins_visible_ms: 2_340,
  priced_pin_painted_ms: 2_350,
  save_data: false,
  device_memory: 4,
  hardware_concurrency: 8,
};

beforeEach(() => {
  performance.clearMarks();
  window.localStorage.clear();
  Object.defineProperty(window.navigator, "doNotTrack", { configurable: true, value: "0" });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetModules();
  vi.unstubAllEnvs();
  posthogState.captures = [];
  posthogState.optedOut = true;
});

describe("map_load_timing at the browser SDK boundary", () => {
  it("passes before_send with the closed shape and a query-free URL", async () => {
    const { sanitizePosthogEvent } = await import("@/lib/posthogClient");
    const event: CaptureResult = {
      uuid: UUID,
      event: MAP_LOAD_TIMING_EVENT,
      properties: {
        ...PAINTED,
        map_chunk_ready_ms: 500,
        slim_venues_ready_ms: 700,
        map_style_load_ms: 1_000,
        map_icons_ready_ms: 1_400,
        pubs_source_loaded_ms: 1_900,
        token: "phc_public",
        distinct_id: ANON,
        $device_id: ANON,
        $current_url: "https://pubmaxxing.com/map?handle=secret",
        $set: { email: "person@example.com" },
        free_text: "secret",
      },
    };
    const sanitized = sanitizePosthogEvent(event);
    expect(sanitized?.event).toBe(MAP_LOAD_TIMING_EVENT);
    expect(sanitized?.properties).toMatchObject(PAINTED);
    expect(sanitized?.properties).toMatchObject({
      map_chunk_ready_ms: 500,
      slim_venues_ready_ms: 700,
      map_style_load_ms: 1_000,
      map_icons_ready_ms: 1_400,
      pubs_source_loaded_ms: 1_900,
    });
    expect(sanitized?.properties.$pathname).toBe("/map");
    expect(sanitized?.properties.$current_url).toBe("https://pubmaxxing.com/map");
    expect(JSON.stringify(sanitized)).not.toMatch(/secret|example\.com/);
  });

  it("sends nothing to the SDK without consent, and one event once consent loads it", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "phc_test");
    const { capturePosthogMapLoadTiming, syncPosthogConsent } = await import("@/lib/posthogClient");

    capturePosthogMapLoadTiming(PAINTED);
    syncPosthogConsent(true);
    await vi.waitFor(() => expect(posthogState.optedOut).toBe(false));
    expect(posthogState.captures).toEqual([]);

    syncPosthogConsent(false);
    syncPosthogConsent(true);
    capturePosthogMapLoadTiming(PAINTED);
    await vi.waitFor(() => expect(posthogState.captures).toHaveLength(1));
    expect(posthogState.captures[0]?.[0]).toBe(MAP_LOAD_TIMING_EVENT);
    expect(posthogState.captures[0]?.[1]).toEqual(PAINTED);

    capturePosthogMapLoadTiming({ ...PAINTED, outcome: "abandoned" }, { beacon: true });
    expect(posthogState.captures[1]?.[2]).toEqual({ transport: "sendBeacon" });
  });
});

it("retains the layer milestone until a priced map mark paints", async () => {
  const { startMapLoadTiming } = await import("@/lib/mapLoadTiming");
  const capture = vi.fn();
  const stop = startMapLoadTiming({ mountMs: performance.now(), venueCount: () => 1, collectionAllowed: () => true, capture });
  performance.mark("pubmax:pins-visible");
  window.dispatchEvent(new Event("pubmax:pins-visible"));
  expect(capture).not.toHaveBeenCalled();
  performance.mark("pubmax:priced-pin-painted");
  window.dispatchEvent(new Event("pubmax:priced-pin-painted"));
  expect(capture).toHaveBeenCalledOnce();
  expect(capture.mock.calls[0]?.[0]).toMatchObject({ outcome: "painted", pins_visible_ms: expect.any(Number), priced_pin_painted_ms: expect.any(Number) });
  stop();
});

describe("visible price sampling", () => {
  it("waits for the loading cover to leave and stops after one priced frame", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    const canvas = document.createElement("canvas");
    canvas.className = "maplibregl-canvas";
    canvas.checkVisibility = () => true;
    const cover = document.createElement("div");
    cover.className = "mapLoading";
    document.body.append(canvas, cover);
    const probe = vi.fn(() => [{}]);
    Object.assign(window, { __pubmaxPaintedMapTapPoints: { priced: probe } });
    const listener = vi.fn();
    window.addEventListener("pubmax:priced-pin-painted", listener);
    const { watchPaintedPrice } = await import("@/lib/watchPaintedPrice");
    const stop = watchPaintedPrice(30_000, performance.now());
    window.dispatchEvent(new Event("pubmax:pins-visible"));
    await Promise.resolve();
    vi.advanceTimersByTime(50);
    expect(probe).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
    cover.style.opacity = "0";
    canvas.checkVisibility = () => false;
    await Promise.resolve();
    vi.advanceTimersByTime(50);
    expect(listener).not.toHaveBeenCalled();
    canvas.checkVisibility = () => true;
    window.dispatchEvent(new Event("pubmax:pin-reveal"));
    await Promise.resolve();
    vi.advanceTimersByTime(50);
    expect(listener).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(2_000);
    expect(listener).toHaveBeenCalledOnce();
    stop();
    cover.remove();
    canvas.remove();
    window.removeEventListener("pubmax:priced-pin-painted", listener);
    delete (window as Window & { __pubmaxPaintedMapTapPoints?: unknown }).__pubmaxPaintedMapTapPoints;
    Reflect.deleteProperty(document, "visibilityState");
  });
});

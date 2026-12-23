// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureResult } from "posthog-js";

import {
  MAP_LOAD_TIMING_EVENT,
  mapLoadDeviceClass,
  sanitizeMapLoadTimingProps,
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
vi.mock("posthog-js", () => ({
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

describe("map_load_timing event shape", () => {
  it("round-trips a painted visit unchanged", () => {
    expect(sanitizeMapLoadTimingProps(PAINTED)).toEqual(PAINTED);
  });

  it("drops anything outside the closed shape, so no free text or URL can leave", () => {
    const sanitized = sanitizeMapLoadTimingProps({
      ...PAINTED,
      email: "person@example.com",
      url: "https://pubmaxxing.com/map?handle=secret",
      venue_name: "The Secret Arms",
      device_memory: 3.7,
      hardware_concurrency: 0,
    });
    expect(sanitized).not.toHaveProperty("email");
    expect(sanitized).not.toHaveProperty("url");
    expect(sanitized).not.toHaveProperty("venue_name");
    expect(sanitized).not.toHaveProperty("device_memory");
    expect(sanitized).not.toHaveProperty("hardware_concurrency");
    expect(JSON.stringify(sanitized)).not.toMatch(/secret|example\.com/i);
  });

  it("rejects an unknown enum, a raw path surface or an impossible clock", () => {
    expect(sanitizeMapLoadTimingProps({ ...PAINTED, outcome: "fast" })).toBeNull();
    expect(sanitizeMapLoadTimingProps({ ...PAINTED, nav_type: "typed" })).toBeNull();
    expect(sanitizeMapLoadTimingProps({ ...PAINTED, effective_type: "5g" })).toBeNull();
    expect(sanitizeMapLoadTimingProps({ ...PAINTED, surface: "/u/someone?x=1" })).toBeNull();
    expect(sanitizeMapLoadTimingProps({ ...PAINTED, elapsed_ms: -1 })).toBeNull();
    expect(sanitizeMapLoadTimingProps({ ...PAINTED, venue_count: Number.NaN })).toBeNull();
    expect(sanitizeMapLoadTimingProps({ ...PAINTED, priced_pin_painted_ms: 90_000_000 })).toBeNull();
  });

  it("keeps a visit to a map opened late in a long-lived tab", () => {
    const late = {
      ...PAINTED,
      mount_ms: 3_600_000,
      map_constructed_ms: 3_600_400,
      scene_built_ms: 3_601_100,
      first_pins_ms: 3_600_900,
      pins_visible_ms: 3_601_800,
      priced_pin_painted_ms: 3_601_810,
      elapsed_ms: 3_601_810,
    };
    expect(sanitizeMapLoadTimingProps(late)).toEqual(late);
  });

  it("never lets a tail visit claim a paint time, and a painted one must carry it", () => {
    expect(sanitizeMapLoadTimingProps({ ...PAINTED, outcome: "timeout" }))
      .not.toHaveProperty("priced_pin_painted_ms");
    const withoutPaint: Partial<MapLoadTimingProps> = { ...PAINTED };
    delete withoutPaint.priced_pin_painted_ms;
    expect(sanitizeMapLoadTimingProps(withoutPaint)).toBeNull();
  });

  it("classes the device by viewport width", () => {
    expect(mapLoadDeviceClass(390)).toBe("phone");
    expect(mapLoadDeviceClass(820)).toBe("tablet");
    expect(mapLoadDeviceClass(1440)).toBe("desktop");
  });
});

describe("map_load_timing at the browser SDK boundary", () => {
  it("keeps bounded stage clocks as integers through both sanitizers", async () => {
    const { sanitizePosthogEvent } = await import("@/lib/posthogClient");
    const raw = {
      ...PAINTED,
      map_chunk_ready_ms: 0,
      slim_venues_ready_ms: 650.4,
      map_style_load_ms: 850.6,
      map_icons_ready_ms: 1_000,
      pubs_source_loaded_ms: 86_400_000,
    };
    const expected = {
      ...PAINTED,
      map_chunk_ready_ms: 0,
      slim_venues_ready_ms: 650,
      map_style_load_ms: 851,
      map_icons_ready_ms: 1_000,
      pubs_source_loaded_ms: 86_400_000,
    };
    expect(sanitizeMapLoadTimingProps(raw)).toEqual(expected);
    expect(sanitizePosthogEvent({
      uuid: UUID,
      event: MAP_LOAD_TIMING_EVENT,
      properties: { ...raw, distinct_id: ANON },
    })?.properties).toMatchObject(expected);
  });

  it.each([
    undefined, null, -1, Number.NaN, Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY, 86_400_001, "650", "https://private.example/?handle=secret",
  ])("omits invalid stage clocks (%s) through both sanitizers", async (invalid) => {
    const { sanitizePosthogEvent } = await import("@/lib/posthogClient");
    const raw = {
      ...PAINTED,
      map_chunk_ready_ms: invalid,
      slim_venues_ready_ms: invalid,
      map_style_load_ms: invalid,
      map_icons_ready_ms: invalid,
      pubs_source_loaded_ms: invalid,
    };
    expect(sanitizeMapLoadTimingProps(raw)).toEqual(PAINTED);
    const sanitized = sanitizePosthogEvent({
      uuid: UUID,
      event: MAP_LOAD_TIMING_EVENT,
      properties: { ...raw, distinct_id: ANON },
    });
    expect(sanitized?.properties).toMatchObject(PAINTED);
    for (const key of [
      "map_chunk_ready_ms", "slim_venues_ready_ms", "map_style_load_ms",
      "map_icons_ready_ms", "pubs_source_loaded_ms",
    ]) {
      expect(sanitized?.properties).not.toHaveProperty(key);
    }
    expect(JSON.stringify(sanitized)).not.toMatch(/private|secret/);
  });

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

  it("keeps no URL for a surface the pageview list does not name", async () => {
    const { sanitizePosthogEvent } = await import("@/lib/posthogClient");
    const sanitized = sanitizePosthogEvent({
      uuid: UUID,
      event: MAP_LOAD_TIMING_EVENT,
      properties: {
        ...PAINTED,
        surface: "other",
        distinct_id: ANON,
        $pathname: "/u/private-handle",
        $current_url: "https://pubmaxxing.com/u/private-handle",
      },
    });
    expect(sanitized).toBeNull();
  });

  it("drops the event without a consented anonymous device id or with a bad shape", async () => {
    const { sanitizePosthogEvent } = await import("@/lib/posthogClient");
    const base: CaptureResult = {
      uuid: UUID,
      event: MAP_LOAD_TIMING_EVENT,
      properties: { ...PAINTED, distinct_id: ANON },
    };
    expect(sanitizePosthogEvent({
      ...base,
      properties: { ...PAINTED, distinct_id: UUID },
    })).toBeNull();
    expect(sanitizePosthogEvent({
      ...base,
      properties: { ...PAINTED, distinct_id: ANON, outcome: "fast" },
    })).toBeNull();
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

describe("map_load_timing exits before the SDK has loaded", () => {
  it("does not persist or replay an abandoned visit on another page", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "");
    const first = await import("@/lib/posthogClient");
    first.syncPosthogConsent(true);
    first.capturePosthogMapLoadTiming({ ...PAINTED, outcome: "abandoned" }, { beacon: true });
    expect(window.localStorage.getItem("pubmaxx:map-load-timing-outbox:v1")).toBeNull();
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "phc_test");
    const next = await import("@/lib/posthogClient");
    next.syncPosthogConsent(true);
    await vi.waitFor(() => expect(posthogState.optedOut).toBe(false));
    expect(posthogState.captures).toEqual([]);
  });
});

it("does not attribute the previous city's paint to a map switch", async () => {
  const { startMapLoadTiming } = await import("@/lib/mapLoadTiming");
  const { startMapEntryTransition } = await import("@/lib/mapEntryTiming");
  const now = vi.spyOn(performance, "now").mockReturnValue(100);
  const previous = vi.fn();
  const stopPrevious = startMapLoadTiming({ mountMs: 100, venueCount: () => 1, collectionAllowed: () => true, capture: previous });
  now.mockReturnValue(200);
  startMapEntryTransition("/manchester/map");
  performance.mark("pubmax:priced-pin-painted", { startTime: 250 });
  window.dispatchEvent(new Event("pubmax:priced-pin-painted"));
  stopPrevious();
  expect(previous).toHaveBeenCalledOnce();

  now.mockReturnValue(300);
  const capture = vi.fn();
  const stop = startMapLoadTiming({ mountMs: 300, venueCount: () => 1, collectionAllowed: () => true, capture });
  try {
    expect(capture).not.toHaveBeenCalled();
    now.mockReturnValue(400);
    performance.mark("pubmax:priced-pin-painted", { startTime: 400 });
    window.dispatchEvent(new Event("pubmax:priced-pin-painted"));
    expect(capture).toHaveBeenCalledOnce();
    expect(capture.mock.calls[0]?.[0]).toMatchObject({
      outcome: "painted", entry_type: "route", entry_start_ms: 200,
      mount_ms: 100, priced_pin_painted_ms: 200,
    });
  } finally {
    stop();
  }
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

it.each(["default", "opted-out", "do-not-track"] as const)("uses the current analytics preference for priced-pin timing: %s", async (preference) => {
  const { startMapLoadTiming } = await import("@/lib/mapLoadTiming");
  const capture = vi.fn();
  const stop = startMapLoadTiming({ mountMs: performance.now(), venueCount: () => 1, capture });
  if (preference === "opted-out") {
    const { setAnalyticsConsent } = await import("@/lib/analytics");
    setAnalyticsConsent(false);
  }
  if (preference === "do-not-track") Object.defineProperty(window.navigator, "doNotTrack", { configurable: true, value: "1" });
  performance.mark("pubmax:priced-pin-painted");
  window.dispatchEvent(new Event("pubmax:priced-pin-painted"));
  expect(capture).toHaveBeenCalledTimes(preference === "default" ? 1 : 0);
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

  it("bounds the pin probe on a busy map that never shows a priced pin", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    const canvas = document.createElement("canvas");
    canvas.className = "maplibregl-canvas";
    canvas.checkVisibility = () => true;
    document.body.append(canvas);
    const probe = vi.fn(() => []);
    Object.assign(window, { __pubmaxPaintedMapTapPoints: { priced: probe } });
    const { watchPaintedPrice } = await import("@/lib/watchPaintedPrice");
    const stop = watchPaintedPrice(30_000, performance.now());
    window.dispatchEvent(new Event("pubmax:pins-visible"));
    const churn = document.createElement("div");
    document.body.append(churn);
    for (let step = 0; step < 300; step += 1) {
      churn.append(document.createElement("span"));
      await Promise.resolve();
      vi.advanceTimersByTime(100);
    }
    // 120 frame checks, then one sample each 500 ms for the rest of the 30 s window.
    expect(probe.mock.calls.length).toBeLessThanOrEqual(185);
    const calls = probe.mock.calls.length;
    vi.advanceTimersByTime(5_000);
    expect(probe.mock.calls.length).toBe(calls);
    stop();
    canvas.remove();
    churn.remove();
    delete (window as Window & { __pubmaxPaintedMapTapPoints?: unknown }).__pubmaxPaintedMapTapPoints;
    Reflect.deleteProperty(document, "visibilityState");
  });
});

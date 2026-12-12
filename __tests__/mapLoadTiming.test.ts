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
    _send_request: vi.fn(),
    kd: { unload: vi.fn() },
    xd: { retriableRequest: vi.fn() },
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
    expect(sanitizeMapLoadTimingProps({ ...PAINTED, pins_visible_ms: 90_000_000 })).toBeNull();
  });

  it("keeps a visit to a map opened late in a long-lived tab", () => {
    const late = {
      ...PAINTED,
      mount_ms: 3_600_000,
      map_constructed_ms: 3_600_400,
      scene_built_ms: 3_601_100,
      first_pins_ms: 3_600_900,
      pins_visible_ms: 3_601_800,
      elapsed_ms: 3_601_810,
    };
    expect(sanitizeMapLoadTimingProps(late)).toEqual(late);
  });

  it("never lets a tail visit claim a paint time, and a painted one must carry it", () => {
    expect(sanitizeMapLoadTimingProps({ ...PAINTED, outcome: "timeout" }))
      .not.toHaveProperty("pins_visible_ms");
    const withoutPaint: Partial<MapLoadTimingProps> = { ...PAINTED };
    delete withoutPaint.pins_visible_ms;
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

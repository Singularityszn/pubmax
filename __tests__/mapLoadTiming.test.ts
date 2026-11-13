// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureResult } from "posthog-js";
import { paintedPinCounts } from "@/components/map/canvas/paintedPins";

import {
  MAP_LOAD_TIMEOUT_MS,
  MAP_LOAD_TIMING_EVENT,
  mapLoadDeviceClass,
  sanitizeMapLoadTimingProps,
  type MapLoadTimingProps,
} from "@/lib/mapLoadTimingEvent";

const posthogState = vi.hoisted(() => ({
  captures: [] as Array<[string, Record<string, unknown>, unknown]>,
  optedOut: true,
}));

vi.mock("posthog-js", () => ({
  default: {
    capture: (name: string, properties: Record<string, unknown>, options?: unknown) => {
      if (!posthogState.optedOut) posthogState.captures.push([name, properties, options]);
    },
    get_distinct_id: () => "anon_0123456789abcdef",
    init: () => undefined,
    opt_in_capturing: () => { posthogState.optedOut = false; },
    opt_out_capturing: () => { posthogState.optedOut = true; },
    reset: () => undefined,
  },
}));

const CONSENT_KEY = "pubmaxx:analytics-consent:v1";
const ANON = "anon_018f47a2-8e71-7a7a-9f18-8b953d45b2da";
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
  priced_venue_count: 640,
  map_constructed_ms: 900,
  scene_built_ms: 1_700,
  first_pins_ms: 1_200,
  pins_visible_ms: 2_340,
  save_data: false,
  device_memory: 4,
  hardware_concurrency: 8,
};

function grantConsent(): void {
  window.localStorage.setItem(CONSENT_KEY, "granted");
}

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

  it("keeps the priced paint milestone only on painted visits", () => {
    expect(sanitizeMapLoadTimingProps({ ...PAINTED, first_priced_pins_ms: 2_350.4 })?.first_priced_pins_ms).toBe(2_350);
    expect(sanitizeMapLoadTimingProps({ ...PAINTED, first_priced_pins_ms: Infinity })).not.toHaveProperty("first_priced_pins_ms");
    expect(sanitizeMapLoadTimingProps({ ...PAINTED, outcome: "timeout", first_priced_pins_ms: 2_350 }))
      .not.toHaveProperty("first_priced_pins_ms");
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

  it("keeps a bounded priced pin count and drops a bad one without losing the visit", () => {
    expect(sanitizeMapLoadTimingProps({ ...PAINTED, priced_venue_count: 0 })?.priced_venue_count).toBe(0);
    const older: Record<string, unknown> = { ...PAINTED };
    delete older.priced_venue_count;
    expect(sanitizeMapLoadTimingProps(older)).toEqual(older);
    for (const bad of [-1, Number.NaN, "640", 900]) {
      expect(sanitizeMapLoadTimingProps({ ...PAINTED, priced_venue_count: bad })).toEqual(older);
    }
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
    expect(sanitized?.properties.surface).toBe("other");
    expect(sanitized?.properties).not.toHaveProperty("$current_url");
    expect(sanitized?.properties).not.toHaveProperty("$pathname");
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
  const OUTBOX_KEY = "pubmaxx:map-load-timing-outbox:v1";
  const ABANDONED: MapLoadTimingProps = (() => {
    const props: MapLoadTimingProps = { ...PAINTED, outcome: "abandoned" };
    delete props.pins_visible_ms;
    return props;
  })();

  /** A page that has consent but whose SDK never loaded before it unloaded. */
  async function exitBeforeSdk(): Promise<void> {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "");
    const { capturePosthogMapLoadTiming, syncPosthogConsent } = await import("@/lib/posthogClient");
    syncPosthogConsent(true);
    capturePosthogMapLoadTiming(ABANDONED, { beacon: true });
    vi.resetModules();
  }

  it("keeps the exit and sends it once, under its own time, from the next consented page", async () => {
    const before = Date.now();
    await exitBeforeSdk();
    expect(window.localStorage.getItem(OUTBOX_KEY)).not.toBeNull();

    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "phc_test");
    const { syncPosthogConsent } = await import("@/lib/posthogClient");
    syncPosthogConsent(true);
    await vi.waitFor(() => expect(posthogState.captures).toHaveLength(1));

    const [name, props, options] = posthogState.captures[0] ?? [];
    expect(name).toBe(MAP_LOAD_TIMING_EVENT);
    expect(props).toEqual(ABANDONED);
    const timestamp = (options as { timestamp?: Date } | undefined)?.timestamp;
    expect(timestamp?.getTime()).toBeGreaterThanOrEqual(before);
    expect(timestamp?.getTime()).toBeLessThanOrEqual(Date.now());
    expect(window.localStorage.getItem(OUTBOX_KEY)).toBeNull();
  });

  it("forgets the stored exit when consent is withdrawn", async () => {
    await exitBeforeSdk();
    const { syncPosthogConsent } = await import("@/lib/posthogClient");
    syncPosthogConsent(false);
    expect(window.localStorage.getItem(OUTBOX_KEY)).toBeNull();
  });

  it("drops a stored exit that is over a day old or outside the closed shape", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "phc_test");
    window.localStorage.setItem(OUTBOX_KEY, JSON.stringify({
      timing: ABANDONED,
      at: Date.now() - 90_000_000,
    }));
    const first = await import("@/lib/posthogClient");
    first.syncPosthogConsent(true);
    await vi.waitFor(() => expect(posthogState.optedOut).toBe(false));
    expect(posthogState.captures).toEqual([]);
    expect(window.localStorage.getItem(OUTBOX_KEY)).toBeNull();

    window.localStorage.setItem(OUTBOX_KEY, JSON.stringify({
      timing: { ...ABANDONED, email: "person@example.com", outcome: "fast" },
      at: Date.now(),
    }));
    first.syncPosthogConsent(false);
    window.localStorage.setItem(OUTBOX_KEY, JSON.stringify({
      timing: { ...ABANDONED, outcome: "fast" },
      at: Date.now(),
    }));
    first.syncPosthogConsent(true);
    await vi.waitFor(() => expect(posthogState.optedOut).toBe(false));
    expect(posthogState.captures).toEqual([]);
  });
});

describe("startMapLoadTiming", () => {
  async function start(overrides: Partial<Parameters<
    typeof import("@/lib/mapLoadTiming").startMapLoadTiming
  >[0]> = {}) {
    const { startMapLoadTiming } = await import("@/lib/mapLoadTiming");
    const { markPubmaxTiming } = await import("@/lib/performanceMarks");
    const capture = vi.fn();
    const stop = startMapLoadTiming({
      mountMs: performance.now(),
      venueCount: () => 812,
      pricedVenueCount: () => 640,
      subscribeToRender: () => () => {},
      capture,
      ...overrides,
    });
    return { capture, stop, markPubmaxTiming };
  }

  it("captures the first loading stages after a late mount on the document clock", async () => {
    grantConsent();
    const now = vi.spyOn(performance, "now").mockReturnValue(3_600_000);
    performance.mark("pubmax:map-chunk-ready", { startTime: 100 });
    performance.mark("pubmax:slim-venues-ready", { startTime: 200 });
    performance.mark("pubmax:map-style-load", { startTime: 300 });
    performance.mark("pubmax:map-icons-ready", { startTime: 400 });
    performance.mark("pubmax:pubs-source-loaded", { startTime: 500 });
    performance.mark("pubmax:pins-visible", { startTime: 600 });

    const { capture, stop } = await start({ mountMs: 3_600_000 });
    performance.mark("pubmax:map-chunk-ready", { startTime: 3_600_100 });
    performance.mark("pubmax:slim-venues-ready", { startTime: 3_600_200 });
    performance.mark("pubmax:map-style-load", { startTime: 3_600_300 });
    performance.mark("pubmax:map-icons-ready", { startTime: 3_600_400 });
    performance.mark("pubmax:pubs-source-loaded", { startTime: 3_600_500 });
    performance.mark("pubmax:map-chunk-ready", { startTime: 3_600_700 });
    performance.mark("pubmax:slim-venues-ready", { startTime: 3_600_800 });
    performance.mark("pubmax:map-style-load", { startTime: 3_600_900 });
    performance.mark("pubmax:map-icons-ready", { startTime: 3_601_000 });
    performance.mark("pubmax:pubs-source-loaded", { startTime: 3_601_100 });
    performance.mark("pubmax:pins-visible", { startTime: 3_601_200 });
    now.mockReturnValue(3_601_250);
    window.dispatchEvent(new Event("pubmax:pins-visible"));
    window.dispatchEvent(new Event("pubmax:pins-visible"));
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false }));
    stop();

    expect(capture.mock.calls).toEqual([
      [expect.objectContaining({
        outcome: "painted",
        mount_ms: 3_600_000,
        elapsed_ms: 3_601_250,
        map_chunk_ready_ms: 3_600_100,
        slim_venues_ready_ms: 3_600_200,
        map_style_load_ms: 3_600_300,
        map_icons_ready_ms: 3_600_400,
        pubs_source_loaded_ms: 3_600_500,
        pins_visible_ms: 3_601_200,
      }), {}],
    ]);
  });

  it.each(["painted", "timeout", "abandoned"] as const)(
    "leaves missing stages absent on one %s outcome",
    async (outcome) => {
      grantConsent();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const now = vi.spyOn(performance, "now").mockReturnValue(3_600_000);
      performance.mark("pubmax:slim-venues-ready", { startTime: 100 });
      performance.mark("pubmax:map-style-load", { startTime: 200 });
      performance.mark("pubmax:map-icons-ready", { startTime: 300 });
      performance.mark("pubmax:pubs-source-loaded", { startTime: 400 });
      const { capture, stop } = await start({ mountMs: 3_600_000 });
      performance.mark("pubmax:map-chunk-ready", { startTime: 3_600_000 });
      if (outcome === "painted") {
        now.mockReturnValue(3_601_000);
        performance.mark("pubmax:pins-visible", { startTime: 3_601_000 });
        window.dispatchEvent(new Event("pubmax:pins-visible"));
      } else if (outcome === "timeout") {
        now.mockReturnValue(3_630_000);
        vi.advanceTimersByTime(MAP_LOAD_TIMEOUT_MS);
      } else {
        stop();
      }
      window.dispatchEvent(new Event("pubmax:pins-visible"));
      stop();
      vi.advanceTimersByTime(MAP_LOAD_TIMEOUT_MS);

      expect(capture.mock.calls).toEqual([
        [expect.objectContaining({ outcome, map_chunk_ready_ms: 3_600_000 }), {}],
      ]);
      const [props] = capture.mock.calls[0] as [MapLoadTimingProps];
      expect(props).not.toHaveProperty("slim_venues_ready_ms");
      expect(props).not.toHaveProperty("map_style_load_ms");
      expect(props).not.toHaveProperty("map_icons_ready_ms");
      expect(props).not.toHaveProperty("pubs_source_loaded_ms");
      expect(sanitizeMapLoadTimingProps(props)).toEqual(props);
    },
  );

  it("sends one painted event carrying this visit's milestones", async () => {
    grantConsent();
    performance.mark("pubmax:first-pins"); // a previous visit in this document
    const { capture, stop, markPubmaxTiming } = await start();

    markPubmaxTiming("pubmax:map-constructed");
    markPubmaxTiming("pubmax:map-scene-built");
    markPubmaxTiming("pubmax:first-pins");
    markPubmaxTiming("pubmax:pins-visible");
    markPubmaxTiming("pubmax:pins-visible");
    stop();

    expect(capture).toHaveBeenCalledTimes(1);
    const [props, options] = capture.mock.calls[0] as [MapLoadTimingProps, unknown];
    expect(options).toEqual({});
    expect(props.outcome).toBe("painted");
    expect(props.venue_count).toBe(812);
    expect(props.priced_venue_count).toBe(640);
    expect(props.surface).toBe("/");
    for (const key of ["map_constructed_ms", "scene_built_ms", "first_pins_ms", "pins_visible_ms"] as const) {
      expect(props[key]).toBeGreaterThanOrEqual(props.mount_ms);
    }
    expect(sanitizeMapLoadTimingProps(props)).toEqual(props);
  });

  it("waits beyond an empty reveal for rendered priced membership", async () => {
    grantConsent();
    let priced = 0;
    let render = () => {};
    const detach = vi.fn();
    const { capture, stop, markPubmaxTiming } = await start({
      pricedVenueCount: () => priced,
      subscribeToRender: (listener) => { render = listener; return detach; },
    });
    markPubmaxTiming("pubmax:pins-visible");
    render();
    expect(capture).not.toHaveBeenCalled();
    priced = 1;
    render();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture.mock.calls[0]?.[0]).toMatchObject({ outcome: "painted", priced_venue_count: 1 });
    expect(capture.mock.calls[0]?.[0].first_priced_pins_ms)
      .toBeGreaterThanOrEqual(capture.mock.calls[0]?.[0].pins_visible_ms);
    expect(detach).toHaveBeenCalledTimes(1);
    stop();
  });

  it("records a timeout when revealed pins have no rendered prices", async () => {
    grantConsent();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { capture, stop, markPubmaxTiming } = await start({ pricedVenueCount: () => 0 });
    markPubmaxTiming("pubmax:pins-visible");
    vi.advanceTimersByTime(MAP_LOAD_TIMEOUT_MS);
    expect(capture.mock.calls[0]?.[0]).toMatchObject({ outcome: "timeout", priced_venue_count: 0 });
    expect(capture.mock.calls[0]?.[0]).not.toHaveProperty("first_priced_pins_ms");
    stop();
  });

  it("records the tail as a timeout when pins never paint within 30 s", async () => {
    grantConsent();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { capture, stop, markPubmaxTiming } = await start();

    vi.advanceTimersByTime(MAP_LOAD_TIMEOUT_MS - 50);
    expect(capture).not.toHaveBeenCalled();
    vi.advanceTimersByTime(50);
    markPubmaxTiming("pubmax:pins-visible");
    stop();

    expect(capture).toHaveBeenCalledTimes(1);
    const [props] = capture.mock.calls[0] as [MapLoadTimingProps];
    expect(props.outcome).toBe("timeout");
    expect(props).not.toHaveProperty("pins_visible_ms");
    expect(sanitizeMapLoadTimingProps(props)).toEqual(props);
  });

  it("records an exit before the pins as abandoned, by beacon on pagehide", async () => {
    grantConsent();
    const left = await start();
    left.stop();
    expect(left.capture.mock.calls[0]?.[0]).toMatchObject({ outcome: "abandoned" });

    const hidden = await start();
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false }));
    hidden.stop();
    expect(hidden.capture).toHaveBeenCalledTimes(1);
    expect(hidden.capture.mock.calls[0]).toEqual([
      expect.objectContaining({ outcome: "abandoned" }),
      { beacon: true },
    ]);
  });

  it("sends nothing without analytics consent, after a denial, or under Do-Not-Track", async () => {
    const noAnswer = await start();
    noAnswer.markPubmaxTiming("pubmax:pins-visible");
    expect(noAnswer.capture).not.toHaveBeenCalled();

    window.localStorage.setItem(CONSENT_KEY, "denied");
    const denied = await start();
    denied.stop();
    expect(denied.capture).not.toHaveBeenCalled();

    grantConsent();
    Object.defineProperty(window.navigator, "doNotTrack", { configurable: true, value: "1" });
    const dnt = await start();
    dnt.markPubmaxTiming("pubmax:pins-visible");
    expect(dnt.capture).not.toHaveBeenCalled();
  });
});

describe("rendered price membership for map load timing", () => {
  const feature = (layer: string, properties: Record<string, unknown>) => ({ layer: { id: layer }, properties });
  function mapWith(features: ReturnType<typeof feature>[]) {
    const container = document.createElement("div");
    vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 390, 844));
    return {
      getContainer: () => container,
      getLayer: () => ({}),
      getLayoutProperty: (_id: string, _property: string) => "visible",
      getPaintProperty: (_id: string, _property: string) => 1,
      queryRenderedFeatures: ({ layers }: { layers: string[] }) => features.filter((item) => layers.includes(item.layer.id)),
    };
  }

  it("reads filtered rendered pins, deduplicates selected copies, and includes priced clusters", () => {
    const map = mapWith([
      feature("pubs-price-pill", { id: "priced", priceLabel: "£5.00" }),
      feature("pubs-price-pill-selected", { id: "priced", priceLabel: "£5.00" }),
      feature("pubs-price-pill-selected", { id: "selected", priceLabel: "£4.00" }),
      feature("pubs-point", { id: "unpriced" }),
      feature("cluster-count", { cluster_id: 1, minPrice: 4.5 }),
      feature("cluster-count", { cluster_id: 2, minPrice: 9999 }),
      feature("uk-base-point", { id: "base" }),
    ]);
    expect(paintedPinCounts(map as never)).toEqual({ venueCount: 5, pricedVenueCount: 3 });
    expect(paintedPinCounts(mapWith([]) as never)).toEqual({ venueCount: 0, pricedVenueCount: 0 });
  });

  it.each(["pubs-point", "pubs-point-selected"])(
    "does not use %s glyph membership as evidence of optional price text",
    (layer) => {
      const map = mapWith([feature(layer, { id: "aging", priceLabel: "£5.00" })]);
      expect(paintedPinCounts(map as never)).toEqual({ venueCount: 1, pricedVenueCount: 0 });
    },
  );

  it.each(["pubs-price-pill", "pubs-price-pill-selected"])(
    "does not count a %s price when its text is transparent",
    (layer) => {
      const map = mapWith([feature(layer, { id: "priced", priceLabel: "£5.00" })]);
      map.getPaintProperty = (_id, property) => property === "text-opacity" ? 0 : 1;
      expect(paintedPinCounts(map as never)).toEqual({ venueCount: 1, pricedVenueCount: 0 });
    },
  );

  it.each(["hidden", "transparent"])("does not count %s pin layers", (state) => {
    const map = mapWith([feature("pubs-price-pill", { id: "priced", priceLabel: "£5.00" })]);
    if (state === "hidden") map.getLayoutProperty = () => "none";
    else map.getPaintProperty = () => 0;
    expect(paintedPinCounts(map as never)).toEqual({ venueCount: 0, pricedVenueCount: 0 });
  });

  it("counts visible desktop cluster discs and follows price removal", () => {
    const map = mapWith([]);
    const marker = document.createElement("div");
    marker.setAttribute("data-map-cluster-id", "7");
    marker.setAttribute("data-map-priced-cluster", "1");
    vi.spyOn(marker, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 40, 40));
    map.getContainer().append(marker);
    expect(paintedPinCounts(map as never)).toEqual({ venueCount: 1, pricedVenueCount: 1 });
    marker.setAttribute("data-map-priced-cluster", "0");
    expect(paintedPinCounts(map as never)).toEqual({ venueCount: 1, pricedVenueCount: 0 });
    marker.style.opacity = "0";
    expect(paintedPinCounts(map as never)).toEqual({ venueCount: 0, pricedVenueCount: 0 });
    marker.style.opacity = "1";
    vi.spyOn(marker, "getBoundingClientRect").mockReturnValue(new DOMRect(500, 100, 40, 40));
    expect(paintedPinCounts(map as never)).toEqual({ venueCount: 0, pricedVenueCount: 0 });
  });
});

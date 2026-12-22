// @vitest-environment jsdom
import { validateStyleMin, createExpression, v8 } from "@maplibre/maplibre-gl-style-spec";
import type * as maplibregl from "maplibre-gl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  latchMapReaderLocationWatch,
  MAP_READER_LOCATION_LATCH_EVENT,
  mapReaderPositionFromGeolocation,
  mapReaderPositionGeoJSON,
  mapReaderPositionInView,
  USER_LOCATION_ACCURACY_RADIUS_PX,
} from "@/lib/mapReaderPosition";
import { renewLocationWatches, requestCurrentPosition } from "@/lib/mapLocationExposure";
import type { MapReaderPosition } from "@/lib/mapReaderPosition";
import { attachMapReaderPositionWatch } from "@/lib/mapReaderPositionWatch";
import { syncReaderPositionOnMap } from "@/components/map/canvas/readerPositionProbe";
import { readerOnCanvas } from "@/components/map/canvas/useReaderOnCanvas";


describe("mapReaderPositionGeoJSON", () => {
  it("carries accuracy and latitude on the feature for the accuracy ring", () => {
    const collection = mapReaderPositionGeoJSON({
      lat: 51.5,
      lng: -0.12,
      accuracyMeters: 42,
    });
    expect(collection.features).toHaveLength(1);
    const props = collection.features[0]?.properties as Record<string, number>;
    expect(props.accuracyMeters).toBe(42);
    expect(props.lat).toBe(51.5);
    expect(collection.features[0]?.geometry).toEqual({
      type: "Point",
      coordinates: [-0.12, 51.5],
    });
  });
});

// MapLibre's world is 512 pixels wide at zoom 0 (Transform.worldSize is
// tileSize * 2 ** zoom, tileSize 512), so this is the metres a pixel covers on
// the equator there. The test derives the truth rather than restating the
// module's own constant.
const METRES_PER_PIXEL_AT_ZOOM_0 = 40075016.686 / 512;

describe("USER_LOCATION_ACCURACY_RADIUS_PX", () => {
  it("is a style MapLibre accepts, so the ring layer is actually added", () => {
    const errors = validateStyleMin({
      version: 8,
      name: "accuracy-ring",
      sources: {
        "user-location": {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        },
      },
      layers: [
        {
          id: "user-location-accuracy",
          type: "circle",
          source: "user-location",
          paint: { "circle-radius": USER_LOCATION_ACCURACY_RADIUS_PX },
        },
      ],
    } as never);
    expect(errors.map((error) => error.message)).toEqual([]);
  });

  it("draws the fix's own metres, at the reader's latitude and zoom", () => {
    const compiled = createExpression(
      USER_LOCATION_ACCURACY_RADIUS_PX as never,
      v8.paint_circle["circle-radius"] as never,
    );
    expect(compiled.result).toBe("success");
    if (compiled.result !== "success") return;

    const accuracyMeters = 25;
    const lat = 51.5;
    const feature = {
      type: "Feature",
      properties: { accuracyMeters, lat },
      geometry: { type: "Point", coordinates: [-0.12, lat] },
    } as never;

    for (const zoom of [11, 13, 15, 16, 18]) {
      const metresPerPixel =
        (METRES_PER_PIXEL_AT_ZOOM_0 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
      const expected = accuracyMeters / metresPerPixel;
      expect(compiled.value.evaluate({ zoom }, feature)).toBeCloseTo(expected, 6);
    }
  });
});

describe("attachMapReaderPositionWatch", () => {
  let watchSuccess: PositionCallback | null = null;
  let watchError: PositionErrorCallback | null = null;

  beforeEach(() => {
    watchSuccess = null;
    watchError = null;
    const geolocation = {
      watchPosition: vi.fn((success: PositionCallback, error?: PositionErrorCallback | null) => {
        watchSuccess = success;
        watchError = error ?? null;
        return 1;
      }),
      clearWatch: vi.fn(),
    };
    Object.defineProperty(globalThis.navigator, "geolocation", {
      configurable: true,
      value: geolocation,
    });
    Object.defineProperty(globalThis.navigator, "permissions", {
      configurable: true,
      value: {
        query: vi.fn(async () => ({
          state: "prompt",
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        })),
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("updates on each watch callback", () => {
    const updates: Array<MapReaderPosition | null> = [];
    const detach = attachMapReaderPositionWatch((position) => {
      updates.push(position);
    });

    latchMapReaderLocationWatch();
    expect(navigator.geolocation.watchPosition).toHaveBeenCalled();

    watchSuccess?.({
      coords: {
        latitude: 51.51,
        longitude: -0.11,
        accuracy: 18,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
      },
      timestamp: Date.now(),
    } as GeolocationPosition);

    watchSuccess?.({
      coords: {
        latitude: 51.52,
        longitude: -0.1,
        accuracy: 30,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
      },
      timestamp: Date.now(),
    } as GeolocationPosition);

    expect(updates.at(-1)).toEqual({
      lat: 51.52,
      lng: -0.1,
      accuracyMeters: 30,
    });

    detach();
  });

  it("starts watch when permission is already granted", async () => {
    vi.mocked(navigator.permissions!.query).mockResolvedValueOnce({
      state: "granted",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as PermissionStatus);

    const detach = attachMapReaderPositionWatch(() => {});
    await Promise.resolve();
    expect(navigator.geolocation.watchPosition).toHaveBeenCalled();
    detach();
  });

  it("starts no watch when the watcher detaches before the permission query answers", async () => {
    let resolveQuery: (status: PermissionStatus) => void = () => {};
    const addEventListener = vi.fn();
    vi.mocked(navigator.permissions!.query).mockReturnValueOnce(
      new Promise<PermissionStatus>((resolve) => {
        resolveQuery = resolve;
      }),
    );
    const updates: Array<MapReaderPosition | null> = [];

    const detach = attachMapReaderPositionWatch((position) => updates.push(position));
    detach();

    resolveQuery({
      state: "granted",
      addEventListener,
      removeEventListener: vi.fn(),
    } as unknown as PermissionStatus);
    await Promise.resolve();
    await Promise.resolve();

    expect(navigator.geolocation.watchPosition).not.toHaveBeenCalled();
    expect(addEventListener).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it("keeps watching through a transient fix error", () => {
    const updates: Array<MapReaderPosition | null> = [];
    const detach = attachMapReaderPositionWatch((position) => updates.push(position));
    latchMapReaderLocationWatch();

    watchSuccess?.({
      coords: {
        latitude: 51.51,
        longitude: -0.11,
        accuracy: 18,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
      },
      timestamp: Date.now(),
    } as GeolocationPosition);

    // A timeout indoors is the common case, and watchPosition keeps running
    // after one. Clearing the watch here left the reader with no dot for the
    // life of the page.
    watchError?.({ code: 3, message: "timeout" } as GeolocationPositionError);

    expect(navigator.geolocation.clearWatch).not.toHaveBeenCalled();
    expect(updates.at(-1)).toEqual({ lat: 51.51, lng: -0.11, accuracyMeters: 18 });
    detach();
  });

  it("stops and clears the dot when permission is denied", () => {
    const updates: Array<MapReaderPosition | null> = [];
    const detach = attachMapReaderPositionWatch((position) => updates.push(position));
    latchMapReaderLocationWatch();

    watchError?.({ code: 1, message: "denied" } as GeolocationPositionError);

    expect(navigator.geolocation.clearWatch).toHaveBeenCalledWith(1);
    expect(updates.at(-1)).toBeNull();
    detach();
  });

  it("lets go of the device while a new position is asked for, and keeps the dot", async () => {
    const updates: Array<MapReaderPosition | null> = [];
    const detach = attachMapReaderPositionWatch((position) => updates.push(position));
    renewLocationWatches();
    await Promise.resolve();
    expect(navigator.geolocation.watchPosition).not.toHaveBeenCalled();

    latchMapReaderLocationWatch();
    renewLocationWatches();
    expect(navigator.geolocation.clearWatch, "the browser may still be asking the person").not.toHaveBeenCalled();
    watchError?.({ code: 3, message: "timeout" } as GeolocationPositionError);
    renewLocationWatches();
    expect(navigator.geolocation.clearWatch).toHaveBeenCalledTimes(1);
    expect(navigator.geolocation.watchPosition).toHaveBeenCalledTimes(1);

    await Promise.resolve();
    expect(navigator.geolocation.watchPosition).toHaveBeenCalledTimes(2);
    expect(updates).toEqual([]);
    detach();
  });

  it("lets go of the device for every new request, but not to read the stored position", async () => {
    const detach = attachMapReaderPositionWatch(() => undefined);
    latchMapReaderLocationWatch();
    watchError?.({ code: 3, message: "timeout" } as GeolocationPositionError);
    const { clearWatch, watchPosition } = navigator.geolocation;
    const getCurrentPosition = vi.fn();
    requestCurrentPosition(vi.fn(), null, { timeout: 0 }, { getCurrentPosition });
    expect(clearWatch).not.toHaveBeenCalled();
    getCurrentPosition.mockImplementation(() => expect(clearWatch).toHaveBeenCalledTimes(1));
    requestCurrentPosition(vi.fn(), null, undefined, { getCurrentPosition });
    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    expect(watchPosition).toHaveBeenCalledTimes(2);
    detach();
  });
});

describe("mapReaderPositionFromGeolocation", () => {
  it("rejects invalid coordinates", () => {
    expect(
      mapReaderPositionFromGeolocation({
        coords: {
          latitude: Number.NaN,
          longitude: 0,
          accuracy: 10,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
        },
        timestamp: 0,
      } as GeolocationPosition),
    ).toBeNull();
  });
});

describe("mapReaderPositionInView", () => {
  const view = { west: -0.1, east: -0.08, south: 51.52, north: 51.53 };
  it("keeps a position on the map in front of the reader, edges included", () => {
    const inside = { lat: 51.5257, lng: -0.0875 };
    expect(mapReaderPositionInView(inside, view)).toBe(inside);
    expect(mapReaderPositionInView({ lat: 51.52, lng: -0.1 }, view)).not.toBeNull();
  });
  it("answers null off the map, with no position, or before the map has bounds", () => {
    expect(mapReaderPositionInView({ lat: 53.8, lng: -1.55 }, view)).toBeNull();
    expect(mapReaderPositionInView(null, view)).toBeNull();
    expect(mapReaderPositionInView({ lat: 51.5257, lng: -0.0875 }, null)).toBeNull();
  });
});

describe("readerOnCanvas", () => {
  const map = (x: number, y: number, padding?: { top: number; right: number; bottom: number; left: number }) => ({
    project: () => ({ x, y }),
    getContainer: () => ({ clientWidth: 390, clientHeight: 844 }),
    getPadding: padding ? () => padding : undefined,
  }) as unknown as Parameters<typeof readerOnCanvas>[0];
  it("holds a point that projects inside the rendered container, edges included", () => {
    expect(readerOnCanvas(map(195, 400), 51.5, -0.1)).toBe(true);
    expect(readerOnCanvas(map(0, 0), 51.5, -0.1)).toBe(true);
    expect(readerOnCanvas(map(390, 844), 51.5, -0.1)).toBe(true);
  });
  it("refuses a point past any edge, as a pitched view's corner is", () => {
    expect(readerOnCanvas(map(-1, 400), 51.5, -0.1)).toBe(false);
    expect(readerOnCanvas(map(391, 400), 51.5, -0.1)).toBe(false);
    expect(readerOnCanvas(map(195, -1), 51.5, -0.1)).toBe(false);
    expect(readerOnCanvas(map(195, 845), 51.5, -0.1)).toBe(false);
  });
  it("refuses a point under the chrome and card band the padding reserves", () => {
    const padded = { top: 112, right: 0, bottom: 296, left: 0 };
    expect(readerOnCanvas(map(195, 400, padded), 51.5, -0.1)).toBe(true);
    expect(readerOnCanvas(map(195, 112, padded), 51.5, -0.1)).toBe(true);
    expect(readerOnCanvas(map(195, 548, padded), 51.5, -0.1)).toBe(true);
    expect(readerOnCanvas(map(195, 111, padded), 51.5, -0.1)).toBe(false);
    expect(readerOnCanvas(map(195, 549, padded), 51.5, -0.1)).toBe(false);
  });
});

describe("map reader position latch", () => {
  it("dispatches the latch event the watcher listens for", () => {
    const handler = vi.fn();
    window.addEventListener(MAP_READER_LOCATION_LATCH_EVENT, handler);
    latchMapReaderLocationWatch();
    window.removeEventListener(MAP_READER_LOCATION_LATCH_EVENT, handler);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe("syncReaderPositionOnMap", () => {
  it("updates the GeoJSON source and never moves the camera", () => {
    const setData = vi.fn();
    const flyTo = vi.fn();
    const easeTo = vi.fn();
    const jumpTo = vi.fn();
    const fitBounds = vi.fn();
    const setCenter = vi.fn();
    const map = {
      getSource: () => ({ setData }),
      flyTo,
      easeTo,
      jumpTo,
      fitBounds,
      setCenter,
    } as unknown as maplibregl.Map;

    const data = mapReaderPositionGeoJSON({
      lat: 51.5,
      lng: -0.12,
      accuracyMeters: 20,
    });
    syncReaderPositionOnMap(map, data);
    expect(setData).toHaveBeenCalledWith(data);
    expect(flyTo).not.toHaveBeenCalled();
    expect(easeTo).not.toHaveBeenCalled();
    expect(jumpTo).not.toHaveBeenCalled();
    expect(fitBounds).not.toHaveBeenCalled();
    expect(setCenter).not.toHaveBeenCalled();
  });
});


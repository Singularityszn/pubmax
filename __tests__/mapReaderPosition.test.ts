// @vitest-environment jsdom
import type * as maplibregl from "maplibre-gl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  latchMapReaderLocationWatch,
  mapReaderPositionGeoJSON,
} from "@/lib/mapReaderPosition";
import type { MapReaderPosition } from "@/lib/mapReaderPosition";
import { attachMapReaderPositionWatch } from "@/lib/mapReaderPositionWatch";
import { syncReaderPositionOnMap } from "@/components/map/canvas/readerPositionProbe";

// MapLibre's world is 512 pixels wide at zoom 0 (Transform.worldSize is
// tileSize * 2 ** zoom, tileSize 512), so this is the metres a pixel covers on
// the equator there. The test derives the truth rather than restating the
// module's own constant.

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

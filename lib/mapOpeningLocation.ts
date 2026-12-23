import { requestCurrentPosition } from "@/lib/mapLocationExposure";
import { safeLocalStorage } from "@/lib/safeStorage";

const STORAGE_KEY = "pubmax:map-opening-location:v1";

export type MapOpeningLocation = {
  lat: number;
  lng: number;
  /** Radius in metres. */
  accuracy?: number;
  /** The browser said "granted" before the read, so the reader allowed it earlier. */
  granted?: true;
};

declare global {
  interface Window {
    __pubmaxShareOpeningRead?: (
      reader: "map" | "warm",
      read: () => Promise<MapOpeningLocation | null>,
    ) => Promise<MapOpeningLocation | null>;
  }
}

export type MapOpeningView = {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
};

export type MapOpeningLocationEnvironment = {
  geolocation?: Pick<Geolocation, "getCurrentPosition">;
  permissions?: Pick<Permissions, "query">;
};

export type MapOpeningLocationReadOptions = {
  /** Automatic map entry must never turn an unknown permission into a prompt. */
  onlyIfGranted?: boolean;
  onPermissionPrompt?: () => void;
};

function validLocation(value: unknown): value is MapOpeningLocation {
  if (!value || typeof value !== "object") return false;
  const raw = value as Record<string, unknown>;
  return (
    typeof raw.lat === "number" && Number.isFinite(raw.lat) &&
    raw.lat >= -90 && raw.lat <= 90 &&
    typeof raw.lng === "number" && Number.isFinite(raw.lng) &&
    raw.lng >= -180 && raw.lng <= 180
  );
}

function resolveStorage(storage?: Storage | null): Storage | null {
  return storage === undefined ? safeLocalStorage() : storage;
}

/** Retire the old exact-coordinate cache without reading its contents. */
export function retireMapOpeningLocation(storage?: Storage | null): void {
  try { resolveStorage(storage)?.removeItem(STORAGE_KEY); } catch {
    // Storage refusal must not block the map.
  }
}

export function resolveMapOpeningLocation(
  lastKnown: MapOpeningLocation | null,
  cityDefault: MapOpeningLocation,
): MapOpeningLocation {
  return validLocation(lastKnown) ? lastKnown : cityDefault;
}

export function resolveMapOpeningView(
  cityView: MapOpeningView,
  location: MapOpeningLocation | null,
  locationZoom: number,
): MapOpeningView {
  if (!validLocation(location)) return cityView;
  return {
    ...cityView,
    center: [location.lng, location.lat],
    zoom: Math.max(cityView.zoom, locationZoom),
  };
}

export async function readOpeningMapLocation(
  environment: MapOpeningLocationEnvironment | null =
    typeof navigator === "undefined" ? null : navigator,
  options: MapOpeningLocationReadOptions = {},
): Promise<MapOpeningLocation | null> {
  if (!environment?.geolocation) return null;
  const geolocation = environment.geolocation;
  const readCurrentLocation = () => new Promise<MapOpeningLocation | null>((resolve) => {
    const settle = (value: MapOpeningLocation | null) => resolve(value);
    try {
      requestCurrentPosition(
        (position) => {
          try {
            const location = {
              lat: position?.coords?.latitude,
              lng: position?.coords?.longitude,
              accuracy: position?.coords?.accuracy,
            };
            settle(validLocation(location) ? location : null);
          } catch {
            settle(null);
          }
        },
        () => settle(null),
        { enableHighAccuracy: false, timeout: 2_000, maximumAge: 60_000 },
        geolocation,
      );
    } catch {
      settle(null);
    }
  });

  if (!environment.permissions || typeof environment.permissions.query !== "function") {
    options.onPermissionPrompt?.();
    return options.onlyIfGranted ? null : readCurrentLocation();
  }
  try {
    const permission = await environment.permissions.query({ name: "geolocation" });
    if (permission?.state === "denied") return null;
    if (permission?.state === "granted") {
      const share = typeof window !== "undefined" && environment === navigator
        ? window.__pubmaxShareOpeningRead
        : undefined;
      const location = await (share ? share("map", readCurrentLocation) : readCurrentLocation());
      return location && { ...location, granted: true };
    }
    if (permission?.state === "prompt") {
      options.onPermissionPrompt?.();
      return null;
    }
  } catch {
    options.onPermissionPrompt?.();
  }
  return options.onlyIfGranted ? null : readCurrentLocation();
}

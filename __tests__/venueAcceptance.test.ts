import { beforeEach, describe, expect, it } from "vitest";

import { NIGHT_PATCHES } from "@/lib/nightPatches";
import { PLANNING_INTENT_TTL_MS, parsePlanningIntent, type PlanningIntentStorage } from "@/lib/planningIntent";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";
import { acceptNearVenue } from "@/lib/venueAcceptance";

// The Near acceptance seam is pure — inject storage + clock and read the result.
// It must never mistake a browse for an acceptance, never guess the source, and
// never claim an acceptance it could not actually persist.

const NOW = Date.parse("2026-07-24T18:00:00.000Z");
const OBSERVED = "2026-07-16T00:00:00.000Z";
const LONDON_VENUE = "the-dove-hammersmith";
const MANCHESTER_VENUE = "venue-mcr-1lwo5lo";
const SOHO = NIGHT_PATCHES.find((patch) => patch.id === "soho")!;

type FakeStorage = PlanningIntentStorage & { map: Map<string, string> };

function memoryStorage(): FakeStorage {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => (map.has(key) ? (map.get(key) as string) : null),
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function throwingStorage(): PlanningIntentStorage {
  return {
    getItem: () => null,
    setItem: () => {
      throw new DOMException("QuotaExceededError");
    },
    removeItem: () => {},
  };
}

function storedIntent(storage: FakeStorage) {
  const raw = storage.map.get(PLANNING_INTENT_STORAGE_KEY);
  return raw ? parsePlanningIntent(raw, NOW) : null;
}

const baseInput = {
  venueId: LONDON_VENUE,
  area: null,
  startsAt: null,
  observedAt: OBSERVED,
  fallbackCityId: "london" as const,
};

describe("acceptNearVenue", () => {
  let storage: FakeStorage;

  beforeEach(() => {
    storage = memoryStorage();
  });

  it("writes source 'near' and the accept deep link on a patch acceptance", () => {
    const result = acceptNearVenue(
      { ...baseInput, area: { kind: "night-patch", id: SOHO.id } },
      { storage, now: NOW },
    );

    expect(result.accepted).toBe(true);
    expect(result.href).toContain("accept=1");
    expect(result.href).toContain("src=near");
    expect(result.telemetry).toEqual({
      source: "near",
      hasArea: true,
      hasDate: false,
      hasProvenance: true,
    });

    const intent = storedIntent(storage);
    expect(intent?.source).toBe("near");
    expect(intent?.acceptedVenueId).toBe(LONDON_VENUE);
    expect(intent?.acceptedArea).toEqual({ kind: "night-patch", id: SOHO.id });
    expect(intent?.startsAt).toBeNull();
    expect(intent?.displayEvidence).toEqual({ kind: "price", observedAt: OBSERVED });
    // Read never extends TTL: the envelope is exactly a two-hour window.
    expect(Date.parse(intent!.expiresAt) - Date.parse(intent!.acceptedAt)).toBe(
      PLANNING_INTENT_TTL_MS,
    );
  });

  it("degrades to the canonical browse link when storage throws — no acceptance, no telemetry", () => {
    const result = acceptNearVenue(
      { ...baseInput, area: { kind: "night-patch", id: SOHO.id } },
      { storage: throwingStorage(), now: NOW },
    );
    expect(result.accepted).toBe(false);
    expect(result.telemetry).toBeNull();
    // Canonical selected URL (browse) — never claims an unrecorded acceptance.
    expect(result.href).toContain("sel=the-dove-hammersmith");
    expect(result.href).not.toContain("accept=1");
  });

  it("keeps the accept link city-aware for a city-prefixed venue", () => {
    const result = acceptNearVenue(
      { ...baseInput, venueId: MANCHESTER_VENUE, fallbackCityId: "london" },
      { storage, now: NOW },
    );
    expect(result.accepted).toBe(true);
    expect(result.href).toContain("/map/manchester");
    expect(result.href).toContain("accept=1");
  });
});

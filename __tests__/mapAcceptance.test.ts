import { beforeEach, describe, it, expect } from "vitest";

import {
  acceptMapVenue,
  canonicalizeAcceptedArrivalSelection,
  invalidateAcceptedArrivalSource,
  readAcceptedArrivalSource,
} from "@/lib/mapAcceptance";
import { createPlanningIntent, parsePlanningIntent, PLANNING_INTENT_TTL_MS, type PlanningIntentStorage } from "@/lib/planningIntent";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";

const NOW = Date.parse("2026-07-24T18:00:00.000Z");
const ACCEPTED_VENUE = "venue-abc";

type FakeStorage = PlanningIntentStorage & {
  map: Map<string, string>;
  reads: number;
};

function memoryStorage(): FakeStorage {
  const map = new Map<string, string>();
  const storage: FakeStorage = {
    map,
    reads: 0,
    getItem: (key) => {
      storage.reads += 1;
      return map.has(key) ? map.get(key)! : null;
    },
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
  return storage;
}

function storedIntent(storage: FakeStorage) {
  const raw = storage.map.get(PLANNING_INTENT_STORAGE_KEY);
  return raw ? parsePlanningIntent(raw, NOW + 1_000) : null;
}

function seedIntent(
  storage: FakeStorage,
  input: Parameters<typeof createPlanningIntent>[0],
): void {
  const intent = createPlanningIntent(input, NOW);
  expect(intent).not.toBeNull();
  storage.map.set(PLANNING_INTENT_STORAGE_KEY, JSON.stringify(intent));
}

describe("acceptMapVenue", () => {
  let storage: FakeStorage;

  beforeEach(() => {
    storage = memoryStorage();
  });

  it.each([
    ["?sel=venue-abc&meet=19%3A45", "2026-07-24T18:45:00.000Z"],
    ["?sel=venue-abc&meet=18%3A30", "2026-07-25T17:30:00.000Z"],
    ["?sel=venue-other&meet=19%3A45", null],
    ["?sel=venue-abc&meet=29%3A15", null],
  ])("carries only this pub's valid London meeting time from %s", (search, startsAt) => {
    const result = acceptMapVenue(
      { cityId: "london", acceptedVenueId: ACCEPTED_VENUE, search },
      { storage, now: NOW },
    );
    expect(storedIntent(storage)?.startsAt).toBe(startsAt);
    expect(result.telemetry?.hasDate).toBe(startsAt !== null);
  });

  it("returns Plan destination and exact acceptance telemetry only after persistence", () => {
    const result = acceptMapVenue(
      {
        cityId: "london",
        acceptedVenueId: ACCEPTED_VENUE,
        search: "?sel=venue-abc",
      },
      { storage, now: NOW },
    );

    expect(result).toEqual({
      accepted: true,
      destination: "/plan",
      telemetry: {
        source: "map-search",
        hasArea: false,
        hasDate: false,
        hasProvenance: false,
      },
    });
    expect(storedIntent(storage)).toMatchObject({
      source: "map-search",
      acceptedVenueId: ACCEPTED_VENUE,
      acceptedArea: null,
      startsAt: null,
      displayEvidence: { kind: "directory", observedAt: null },
    });
  });

  it.each([
    ["near" as const, { kind: "price" as const, observedAt: "2026-07-24T17:00:00.000Z" }],
    ["tonight" as const, { kind: "whats-on" as const, observedAt: "2026-07-24T16:00:00.000Z" }],
    ["pal" as const, { kind: "directory" as const, observedAt: "2026-07-24T15:00:00.000Z" }],
  ])("preserves richer %s intent on a matching accepted arrival", (source, evidence) => {
    const startsAt = "2026-07-24T20:00:00.000Z";
    seedIntent(storage, {
      source,
      cityId: "london",
      acceptedVenueId: ACCEPTED_VENUE,
      acceptedArea: { kind: "borough", name: "Camden" },
      startsAt,
      displayEvidence: evidence,
    });

    const result = acceptMapVenue(
      {
        cityId: "london",
        acceptedVenueId: ACCEPTED_VENUE,
        search: `?sel=${ACCEPTED_VENUE}&accept=1&src=${source}`,
      },
      { storage, now: NOW },
    );

    expect(result).toEqual({
      accepted: true,
      destination: "/plan",
      telemetry: {
        source,
        hasArea: true,
        hasDate: true,
        hasProvenance: true,
      },
    });
    expect(storedIntent(storage)).toMatchObject({
      source,
      acceptedVenueId: ACCEPTED_VENUE,
      acceptedArea: { kind: "borough", name: "Camden" },
      startsAt,
      displayEvidence: evidence,
    });
    expect(storage.reads).toBe(1);
  });

  it("writes a minimal directory intent for a generic Map selection", () => {
    seedIntent(storage, {
      source: "near",
      cityId: "london",
      acceptedVenueId: ACCEPTED_VENUE,
      acceptedArea: { kind: "borough", name: "Camden" },
      startsAt: "2026-07-24T20:00:00.000Z",
      displayEvidence: {
        kind: "price",
        observedAt: "2026-07-24T17:00:00.000Z",
      },
    });

    const result = acceptMapVenue(
      {
        cityId: "london",
        acceptedVenueId: ACCEPTED_VENUE,
        search: `?sel=${ACCEPTED_VENUE}`,
      },
      { storage, now: NOW },
    );

    expect(result.telemetry).toEqual({
      source: "map-search",
      hasArea: false,
      hasDate: false,
      hasProvenance: false,
    });
    expect(storedIntent(storage)).toMatchObject({
      source: "map-search",
      acceptedVenueId: ACCEPTED_VENUE,
      acceptedArea: null,
      startsAt: null,
      displayEvidence: { kind: "directory", observedAt: null },
    });
    expect(storage.reads).toBe(0);
  });

  it.each([
    ["source", "tonight" as const, ACCEPTED_VENUE],
    ["Venue", "near" as const, "venue-different"],
  ])("downgrades an accepted URL when stored intent has a different %s", (_label, source, acceptedVenueId) => {
    seedIntent(storage, {
      source,
      cityId: "london",
      acceptedVenueId,
      acceptedArea: { kind: "borough", name: "Camden" },
      startsAt: "2026-07-24T20:00:00.000Z",
      displayEvidence: {
        kind: "price",
        observedAt: "2026-07-24T17:00:00.000Z",
      },
    });

    const result = acceptMapVenue(
      {
        cityId: "london",
        acceptedVenueId: ACCEPTED_VENUE,
        search: `?sel=${ACCEPTED_VENUE}&accept=1&src=near`,
      },
      { storage, now: NOW },
    );

    expect(result.telemetry?.source).toBe("map-search");
    expect(storedIntent(storage)?.source).toBe("map-search");
  });
});

describe("readAcceptedArrivalSource", () => {
  const query = {
    search: `?sel=${ACCEPTED_VENUE}&accept=1&src=near`,
    selectedVenueId: ACCEPTED_VENUE,
    cityId: "london" as const,
  };

  beforeEach(() => {
    invalidateAcceptedArrivalSource();
  });

  it("asks again for a different Venue, and after an invalidation", () => {
    const storage = memoryStorage();
    seedIntent(storage, {
      source: "near",
      cityId: "london",
      acceptedVenueId: ACCEPTED_VENUE,
      acceptedArea: null,
      startsAt: null,
      displayEvidence: { kind: "directory", observedAt: null },
    });

    expect(readAcceptedArrivalSource(query, { storage, now: NOW })).toBe("near");
    const readsAfterFirst = storage.reads;

    // A different question is a different key, so it is never answered from
    // the previous Venue's cached answer.
    expect(readAcceptedArrivalSource({
      ...query,
      selectedVenueId: "venue-other",
      search: "?sel=venue-other&accept=1&src=near",
    }, { storage, now: NOW })).toBeNull();
    expect(storage.reads).toBeGreaterThan(readsAfterFirst);

    // The same question after a write, a clear, another tab or a history move.
    const readsBeforeInvalidate = storage.reads;
    invalidateAcceptedArrivalSource();
    expect(readAcceptedArrivalSource(query, { storage, now: NOW })).toBe("near");
    expect(storage.reads).toBeGreaterThan(readsBeforeInvalidate);
  });
});

describe("canonicalizeAcceptedArrivalSelection", () => {
  it("moves URL and intent authority together without renewing acceptance", () => {
    const storage = memoryStorage();
    seedIntent(storage, {
      source: "near",
      cityId: "london",
      acceptedVenueId: "venue-alias",
      acceptedArea: null,
      startsAt: null,
      displayEvidence: { kind: "directory", observedAt: null },
    });

    const url = canonicalizeAcceptedArrivalSelection({
      pathname: "/map",
      search: "?sel=venue-alias&accept=1&src=near",
      requestedVenueId: "venue-alias",
      canonicalVenueId: "venue-canonical",
    }, { storage, now: NOW + 60_000 });

    expect(url).toBe("/map?sel=venue-canonical&accept=1&src=near");
    const raw = storage.map.get(PLANNING_INTENT_STORAGE_KEY);
    expect(raw ? JSON.parse(raw) : null).toMatchObject({
      acceptedVenueId: "venue-canonical",
      acceptedAt: new Date(NOW).toISOString(),
      expiresAt: new Date(NOW + PLANNING_INTENT_TTL_MS).toISOString(),
    });
  });
});

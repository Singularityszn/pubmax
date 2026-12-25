import { describe, expect, it } from "vitest";

import { clearPlanningIntent, parsePlanningIntent, PLANNING_INTENT_TTL_MS, readPlanningIntent, settlePlanningIntent, writePlanningIntent, type PlanningIntentInput, type PlanningIntentStorage } from "@/lib/planningIntent";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";

const NOW = Date.parse("2026-07-24T18:00:00.000Z");

const INPUT: PlanningIntentInput = {
  source: "near",
  cityId: "london",
  acceptedVenueId: "venue-abc123",
  acceptedArea: { kind: "night-patch", id: "soho" },
  startsAt: "2026-07-24T19:30:00.000Z",
  displayEvidence: {
    kind: "price",
    observedAt: "2026-07-24T17:45:00.000Z",
  },
};

function memoryStorage(initial?: string): PlanningIntentStorage & {
  values: Map<string, string>;
} {
  const values = new Map<string, string>();
  if (initial !== undefined) values.set(PLANNING_INTENT_STORAGE_KEY, initial);
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => { values.delete(key); },
  };
}

function validRaw(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: 1,
    ...INPUT,
    acceptedAt: new Date(NOW).toISOString(),
    expiresAt: new Date(NOW + PLANNING_INTENT_TTL_MS).toISOString(),
    ...overrides,
  });
}

describe("PlanningIntent V1 parser", () => {
  it("rejects unsupported versions and unknown keys at every level", () => {
    expect(parsePlanningIntent(validRaw({ version: 2 }), NOW)).toBeNull();
    expect(parsePlanningIntent(validRaw({ query: "soho" }), NOW)).toBeNull();
    expect(parsePlanningIntent(validRaw({
      acceptedArea: { kind: "night-patch", id: "soho", lat: 51.5 },
    }), NOW)).toBeNull();
    expect(parsePlanningIntent(validRaw({
      displayEvidence: { ...INPUT.displayEvidence, proof: "signed" },
    }), NOW)).toBeNull();
  });

  it("rejects unsafe Venue values instead of storing URLs, queries, coordinates, or free text", () => {
    for (const acceptedVenueId of [
      "https://example.com/pub",
      "venue-1?q=raw",
      "51.5136,-0.1365",
      "The pub I want",
      "",
      "x".repeat(129),
    ]) {
      expect(parsePlanningIntent(validRaw({ acceptedVenueId }), NOW)).toBeNull();
    }
  });

  it("requires a finite injected clock and canonical ISO timestamps", () => {
    expect(parsePlanningIntent(validRaw(), Number.NaN)).toBeNull();

    for (const [field, value] of [
      ["acceptedAt", "2026-07-24T18:00:00Z"],
      ["expiresAt", "2026-07-24 20:00:00.000Z"],
      ["startsAt", "2026-07-24T19:30:00Z"],
    ] as const) {
      expect(parsePlanningIntent(validRaw({ [field]: value }), NOW)).toBeNull();
    }
    expect(parsePlanningIntent(validRaw({
      displayEvidence: { kind: "price", observedAt: "yesterday" },
    }), NOW)).toBeNull();
  });

  it("requires exact two-hour TTL and treats exact expiry as expired", () => {
    expect(parsePlanningIntent(validRaw({
      expiresAt: new Date(NOW + PLANNING_INTENT_TTL_MS - 1).toISOString(),
    }), NOW)).toBeNull();
    expect(parsePlanningIntent(validRaw(), NOW + PLANNING_INTENT_TTL_MS - 1)).not.toBeNull();
    expect(parsePlanningIntent(validRaw(), NOW + PLANNING_INTENT_TTL_MS)).toBeNull();
  });
});

describe("PlanningIntent storage lifecycle", () => {
  it("never throws when storage access is blocked", () => {
    const blocked: PlanningIntentStorage = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
      removeItem: () => { throw new Error("blocked"); },
    };

    expect(() => readPlanningIntent({ storage: blocked, now: NOW })).not.toThrow();
    expect(readPlanningIntent({ storage: blocked, now: NOW })).toBeNull();
    expect(() => writePlanningIntent(INPUT, { storage: blocked, now: NOW })).not.toThrow();
    expect(writePlanningIntent(INPUT, { storage: blocked, now: NOW })).toBeNull();
    expect(() => clearPlanningIntent({ storage: blocked })).not.toThrow();
  });

  it("retains the exact envelope after generation failure", () => {
    const raw = validRaw();
    const storage = memoryStorage(raw);
    settlePlanningIntent("generation-failed", { storage });
    expect(storage.values.get(PLANNING_INTENT_STORAGE_KEY)).toBe(raw);
  });
});

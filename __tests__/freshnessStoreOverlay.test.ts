// lib/freshnessStoreOverlay.ts's resolveDurableFeedStoreReads is the resolver
// that answers /api/freshness and the freshness-audit cron with the REAL
// four-way outcome (unconfigured / unreachable / empty / ok) of each
// store-backed dataset. It must never collapse "the store could not be
// reached" into "empty" or "fresh" — those are three separate findings and
// resolveStoreStamp downstream depends on telling them apart.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ configured: true }));

const whatsOnReads = vi.hoisted(() => ({
  generatedAt: null as string | null,
  failed: false,
  failure: undefined as string | undefined,
}));

vi.mock("@/lib/weatherSnapshotStore", () => ({
  weatherSnapshotStore: () => ({
    readSnapshot: async () => ({ generatedAt: "2026-07-15T00:00:00Z" }),
  }),
}));

vi.mock("@/lib/whatsOnListingStore", () => ({
  whatsOnListingStore: () => ({
    readGeneratedAt: async () => ({
      generatedAt: whatsOnReads.generatedAt,
      ...(whatsOnReads.failed ? { failed: true as const, failure: whatsOnReads.failure } : {}),
    }),
  }),
}));

vi.mock("@/lib/supabase", () => ({
  isSupabaseConfigured: () => db.configured,
}));

import {
  WEATHER_DATASET_ID,
  WHATS_ON_FEED_KEY,
  resolveDurableFeedStoreReads,
  resolveStoreObservedAt,
} from "@/lib/freshnessStoreOverlay";

beforeEach(() => {
  db.configured = true;
  whatsOnReads.generatedAt = null;
  whatsOnReads.failed = false;
  whatsOnReads.failure = undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("resolveDurableFeedStoreReads — the real four-way read, never guessed", () => {
  it("resolves every store-stamped feed and nothing else", async () => {
    const reads = await resolveDurableFeedStoreReads();
    expect(Object.keys(reads)).toEqual([
      WHATS_ON_FEED_KEY,
      WEATHER_DATASET_ID,
    ]);
  });

  it("reads the weather stamp from the store the cron writes", async () => {
    // The registry used to date this feed by public/data/weather/latest.json,
    // which a read-only serverless filesystem can never advance, so a healthy
    // 6-hourly cron reported stale for ever.
    const reads = await resolveDurableFeedStoreReads();
    expect(reads[WEATHER_DATASET_ID]).toEqual({
      kind: "ok",
      observedAt: "2026-07-15T00:00:00Z",
    });
  });

  it("says an unconfigured weather store is unmeasurable, never fresh", async () => {
    db.configured = false;
    const reads = await resolveDurableFeedStoreReads();
    expect(reads[WEATHER_DATASET_ID]).toEqual({ kind: "unconfigured" });
  });

  it("reports the durable What's-On generation stamp", async () => {
    whatsOnReads.generatedAt = "2026-08-24T05:30:00Z";
    const reads = await resolveDurableFeedStoreReads();
    expect(reads[WHATS_ON_FEED_KEY]).toEqual({
      kind: "ok",
      observedAt: "2026-08-24T05:30:00Z",
    });
  });

  it("reports ordinary durable read failures without inventing a migration fault", async () => {
    whatsOnReads.failed = true;
    whatsOnReads.failure = "network timeout";

    const reads = await resolveDurableFeedStoreReads();

    expect(reads[WHATS_ON_FEED_KEY]).toEqual({
      kind: "unreachable",
      error: "network timeout",
    });
  });

  it("does not overlay an untrusted failed-store watermark", async () => {
    whatsOnReads.failed = true;
    whatsOnReads.failure = "network timeout";
    whatsOnReads.generatedAt = "2026-08-24T05:30:00Z";

    const overlay = await resolveStoreObservedAt();

    expect(overlay).not.toHaveProperty(WHATS_ON_FEED_KEY);
  });

  it("falls back to disk when durable What's-On store is empty", async () => {
    const overlay = await resolveStoreObservedAt();
    expect(overlay).toEqual({ weather: "2026-07-15T00:00:00Z" });
  });

  it("overlays the durable What's-On stamp when listings store answers", async () => {
    whatsOnReads.generatedAt = "2026-08-24T05:30:00Z";

    const overlay = await resolveStoreObservedAt();

    expect(overlay).toMatchObject({
      weather: "2026-07-15T00:00:00Z",
      whats_on: "2026-08-24T05:30:00Z",
    });
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";

import { __resetStableValueCache } from "@/lib/stableValueCache.server";
import {
  loadServedWhatsOnListings,
  loadServedWhatsOnListingsWithFreshness,
} from "@/lib/whatsOnListings.server";
import {
  __resetWhatsOnListingStore,
  memoryWhatsOnListingStore,
  type WhatsOnListingStore,
} from "@/lib/whatsOnListingStore";
import { filterTonight, POINT_ROW_GRACE_MS, tonightServiceWindow, type WhatsOnRow } from "@/lib/whatsOn";

const NOW = Date.parse("2026-08-24T20:00:00.000Z");

function row(over: Partial<WhatsOnRow> = {}): WhatsOnRow {
  return {
    id: "event-1",
    placeName: "Jazz Cafe",
    kind: "event",
    startsAt: "2026-08-24T19:00:00.000Z",
    endsAt: "2026-08-24T22:00:00.000Z",
    title: "Live jazz",
    source: { label: "Ticketmaster", url: "https://www.ticketmaster.co.uk/event/1" },
    observedAt: "2026-08-24T10:00:00.000Z",
    confidence: "listed",
    sourceId: "tm-1",
    ...over,
  };
}

describe("loadServedWhatsOnListings", () => {
  it("asks the store only for the kind and the rows that start before tonight ends", async () => {
    const queries: unknown[] = [];
    const store: WhatsOnListingStore = {
      replaceKind: async () => ({ written: 0 }),
      readAll: async (query) => {
        queries.push(query);
        return { rows: [], generatedAt: null };
      },
      readGeneratedAt: async () => ({ generatedAt: null }),
    };

    await loadServedWhatsOnListings({ store, bundled: [], now: NOW, kind: "sport", window: "tonight" });
    await loadServedWhatsOnListings({ store, bundled: [], now: NOW, kind: "event" });

    expect(queries).toEqual([
      {
        kind: "sport",
        sportStartsFrom: NOW - POINT_ROW_GRACE_MS.sport,
        sportStartsBefore: tonightServiceWindow(NOW).endMs,
        nonSportStartsBefore: tonightServiceWindow(NOW).endMs,
      },
      {
        kind: "event",
        sportStartsFrom: NOW - POINT_ROW_GRACE_MS.sport,
        sportStartsBefore: undefined,
        nonSportStartsBefore: undefined,
      },
    ]);
  });

  it("keeps the kinds it could read and falls back to bundled rows for the rest", async () => {
    const bundled = [row({ id: "bundled", sourceId: "tm-2", title: "Bundled" })];
    const failedStore: WhatsOnListingStore = {
      replaceKind: async () => ({ written: 0 }),
      readGeneratedAt: async () => ({ generatedAt: null, failed: true }),
      readAll: async () => ({
        rows: [row({ title: "Stored" })],
        generatedAt: "2026-08-24T05:30:00.000Z",
        failed: true,
      }),
    };

    const served = await loadServedWhatsOnListings({
      store: failedStore,
      bundled,
      now: NOW,
    });

    expect(served.map((item) => item.title).sort()).toEqual(["Bundled", "Stored"]);
  });
});

describe("the held read", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    __resetStableValueCache();
    __resetWhatsOnListingStore();
  });

  it("does not bring an event back tonight from the bundled file after it moved to a later night", async () => {
    const moved = row({ startsAt: "2026-08-31T19:00:00.000Z", endsAt: "2026-08-31T22:00:00.000Z" });
    await memoryWhatsOnListingStore.replaceKind("event", [moved], moved.observedAt);

    // The first read has no bundled copy, so it stops at tonight's end. The second must not reuse it.
    expect(await loadServedWhatsOnListings({ bundled: [], now: NOW, window: "tonight" })).toEqual([]);
    const served = await loadServedWhatsOnListings({ bundled: [row()], now: NOW, window: "tonight" });
    expect(filterTonight(served, NOW)).toEqual([]);
  });

  it("drops an event and a match that end while their rows are held", async () => {
    const read = vi.spyOn(memoryWhatsOnListingStore, "readAll").mockResolvedValue({
      rows: [
        row(),
        row({ id: "ending", sourceId: "tm-2", endsAt: new Date(NOW + 30_000).toISOString() }),
        // The store stops serving a match by its start, even when its stated end is later.
        row({ id: "match", sourceId: "tm-3", kind: "sport", startsAt: new Date(NOW - POINT_ROW_GRACE_MS.sport + 30_000).toISOString() }),
      ],
      generatedAt: null,
    });
    const idsAt = async (now: number) =>
      (await loadServedWhatsOnListings({ bundled: [], now, window: "tonight" })).map(({ id }) => id);

    expect(await idsAt(NOW)).toEqual(["event-1", "ending", "match"]);
    expect(await idsAt(NOW + 31_000)).toEqual(["event-1"]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reads again after a failed read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(memoryWhatsOnListingStore, "readAll")
      .mockResolvedValueOnce({ rows: [], generatedAt: null, failed: true })
      .mockResolvedValueOnce({ rows: [row()], generatedAt: null });
    const load = () => loadServedWhatsOnListingsWithFreshness({ bundled: [], now: NOW });

    expect(await load()).toMatchObject({ rows: [], readStatus: "degraded" });
    expect(await load()).toMatchObject({ rows: [{ id: "event-1" }], readStatus: "ready" });
  });
});

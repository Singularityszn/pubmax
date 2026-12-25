import { describe, expect, it } from "vitest";

import {
  loadServedWhatsOnListings,
} from "@/lib/whatsOnListings.server";
import type { WhatsOnListingStore } from "@/lib/whatsOnListingStore";
import { POINT_ROW_GRACE_MS, tonightServiceWindow, type WhatsOnRow } from "@/lib/whatsOn";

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
  it("asks the store only for the kind and tonight's sport window", async () => {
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
      },
      { kind: "event", sportStartsFrom: NOW - POINT_ROW_GRACE_MS.sport, sportStartsBefore: undefined },
    ]);
  });

  it("falls back to bundled rows when the durable read fails", async () => {
    const bundled = [row({ title: "Bundled" })];
    const failedStore: WhatsOnListingStore = {
      replaceKind: async () => ({ written: 0 }),
      readGeneratedAt: async () => ({ generatedAt: null, failed: true }),
      readAll: async () => ({
        rows: [row({ title: "Unproven durable row" })],
        generatedAt: "2026-08-24T05:30:00.000Z",
        failed: true,
      }),
    };

    const served = await loadServedWhatsOnListings({
      store: failedStore,
      bundled,
      now: NOW,
    });

    expect(served.map((item) => item.title)).toEqual(["Bundled"]);
  });
});

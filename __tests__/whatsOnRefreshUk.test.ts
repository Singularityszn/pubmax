import { describe, expect, it, vi } from "vitest";

import {
  refreshOfficialWhatsOnListings,
} from "@/lib/whatsOnRefresh.server";
import { whatsOnRowCity } from "@/lib/whatsOnListingStore";
import type { WhatsOnListingStore } from "@/lib/whatsOnListingStore";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { createTicketmasterUkRefreshProvider } from "@/lib/events/ticketmasterUk.server";
import { buildOutVenueMatchIndex } from "@/lib/out/venueMatch";
import type { VenueRef } from "@/lib/venueIndex";

const NOW = Date.parse("2026-08-24T20:00:00.000Z");
const GENERATED = "2026-08-24T20:00:00.000Z";
const LEXINGTON: VenueRef = {
  id: "venue-1137z1c",
  name: "The Lexington",
  borough: "Islington",
  lat: 51.5326,
  lng: -0.1119,
};

function eventRow(id: string): WhatsOnRow {
  return {
    id,
    placeName: "Jazz Cafe",
    kind: "event",
    startsAt: "2026-08-24T19:00:00.000Z",
    endsAt: "2026-08-24T22:00:00.000Z",
    title: "Live jazz",
    source: { label: "Ticketmaster", url: `https://www.ticketmaster.co.uk/event/${id}` },
    observedAt: "2026-08-24T10:00:00.000Z",
    confidence: "listed",
    sourceId: id,
  };
}

function memoryStore(): WhatsOnListingStore {
  const rows = new Map<string, WhatsOnRow[]>();
  return {
    async replaceKind(kind, next) {
      rows.set(kind, next);
      return { written: next.length };
    },
    async readAll(query) {
      return { rows: [...rows.values()].flat().filter((row) => query?.city === "all" || whatsOnRowCity(row) === (query?.city ?? "london")), generatedAt: GENERATED };
    },
    async readGeneratedAt() {
      return { generatedAt: GENERATED };
    },
  };
}

describe("UK What's-On refresh", () => {
  it("keeps a UK-wide provider's rows in the city whose box holds them", async () => {
    const store = memoryStore();
    const manchester = { ...eventRow("tm-manchester"), placeName: "Albert Hall", lat: 53.4766, lng: -2.2475 };
    const london = { ...eventRow("tm-london"), lat: 51.5392, lng: -0.1426 };
    const brighton = { ...eventRow("tm-brighton"), placeName: "Brighton Dome", lat: 50.823, lng: -0.138 };
    const pastGreaterLondon = { ...eventRow("tm-hatfield"), placeName: "Hatfield House", lat: 51.71, lng: -0.2 };
    const noPoint = eventRow("tm-no-point");
    const askedCities: string[] = [];
    const result = await refreshOfficialWhatsOnListings({
      now: NOW,
      store,
      providers: [
        {
          name: "ticketmaster",
          isConfigured: () => true,
          fetchRefresh: async () => [manchester, london, brighton, pastGreaterLondon, noPoint],
        },
      ],
      loadVenueMatchIndex: async (city) => {
        askedCities.push(city);
        return buildOutVenueMatchIndex([LEXINGTON]);
      },
    });

    expect(result.ok).toBe(true);
    expect(result.providers).toEqual([
      expect.objectContaining({
        fetched: 5,
        cityValid: 4,
        rows: 4,
        cities: { manchester: 1, london: 1, uk: 2 },
      }),
    ]);
    expect(askedCities.sort()).toEqual(["london", "manchester"]);
    expect((await store.readAll({ city: "all" })).rows.map((row) => row.id).sort()).toEqual([
      "tm-brighton", "tm-hatfield", "tm-london", "tm-manchester",
    ]);
    expect((await store.readAll()).rows.map((row) => row.id)).toEqual(["tm-london"]);
  });

  it("removes explicitly private Luma events while preserving unseen events", async () => {
    const store = memoryStore();
    const luma = (id: string) => ({ ...eventRow(id), source: { label: "Luma", url: `https://luma.com/${id}` } });
    await store.replaceKind("event", [luma("private"), luma("unseen")], GENERATED);
    await refreshOfficialWhatsOnListings({ now: NOW, store, providers: [{ name: "luma", isConfigured: () => true, fetchRefresh: async () => ({ rows: [], withdrawnIds: ["private"] }) }] });
    expect((await store.readAll({ city: "all" })).rows.map((row) => row.id)).toEqual(["unseen"]);
  });

  it("removes a cancelled show when the rest of that read cannot be used", async () => {
    const store = memoryStore();
    await store.replaceKind("event", [eventRow("off"), eventRow("on")], GENERATED);
    const event = (id: string, more: object) => ({ id, name: id, dates: { start: { dateTime: "2026-08-24T19:00:00Z" } }, ...more });
    const events = [event("off", { dates: { status: { code: "cancelled" } } }), event("on", {}), event("bad", { name: "" })];
    vi.stubEnv("TICKETMASTER_API_KEY", "test-key");
    const result = await refreshOfficialWhatsOnListings({
      now: NOW, store,
      providers: [createTicketmasterUkRefreshProvider({
        fetchImpl: async () => Response.json({ _embedded: { events }, page: { totalPages: 1, totalElements: 3 } }),
        pause: async () => {},
      })],
    });
    vi.unstubAllEnvs();
    expect(result.providers[0]?.error).toBe("Ticketmaster events unreadable");
    expect((await store.readAll({ city: "all" })).rows.map((row) => row.id)).toEqual(["on"]);
  });

  it.each(["event", "music"] as const)("attempts every kind when the %s write fails", async (failedKind) => {
    const store = memoryStore();
    const privateRow = { ...eventRow("private"), source: { label: "Luma", url: "https://luma.com/private" } };
    await store.replaceKind("event", [privateRow], GENERATED);
    const replace = store.replaceKind.bind(store);
    const attempts: string[] = [];
    store.replaceKind = async (kind, rows, generatedAt) => {
      attempts.push(kind);
      if (kind === failedKind) {
        if (kind === "event") throw new Error("write failed");
        return { written: 0, failed: true };
      }
      return replace(kind, rows, generatedAt);
    };
    const result = await refreshOfficialWhatsOnListings({
      now: NOW, store,
      providers: [
        { name: "ticketmaster", isConfigured: () => true, fetchRefresh: async () => [{ ...eventRow("gig"), kind: "music", lat: 51.5392, lng: -0.1426 }] },
        { name: "luma", isConfigured: () => true, fetchRefresh: async () => ({ rows: [], withdrawnIds: ["private"] }) },
      ],
      loadVenueMatchIndex: async () => buildOutVenueMatchIndex([LEXINGTON]),
    });
    expect(attempts).toEqual(["event", "music"]);
    expect(result.ok).toBe(false);
    expect((await store.readAll({ city: "all" })).rows.map((row) => row.id)).toEqual(
      failedKind === "music" ? [] : ["private", "gig"],
    );
  });
});

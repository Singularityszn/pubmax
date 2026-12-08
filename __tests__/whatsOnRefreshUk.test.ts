import { describe, expect, it } from "vitest";

import {
  refreshOfficialWhatsOnListings,
  refreshWhatsOnListings,
} from "@/lib/whatsOnRefresh.server";
import { mapTicketmasterEvent } from "@/lib/whatson/eventNormalise.mjs";
import { whatsOnRowCity } from "@/lib/whatsOnListingStore";
import type { WhatsOnListingStore } from "@/lib/whatsOnListingStore";
import type { WhatsOnRow } from "@/lib/whatsOn";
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

function kindRow(kind: "music"): WhatsOnRow {
  return {
    id: `${kind}-1`,
    placeName: "The Quiz Pub",
    kind,
    startsAt: "2026-08-25T19:30:00.000Z",
    title: `${kind} listing`,
    source: { label: "The Quiz Pub", url: "https://example.com/the-quiz-pub" },
    observedAt: "2026-08-24T10:00:00.000Z",
    confidence: "listed",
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
  it("moves a Ticketmaster event between kinds without primary key collisions", async () => {
    const store = memoryStore();
    const replace = store.replaceKind.bind(store);
    store.replaceKind = async (kind, rows, generatedAt) => {
      const existing = (await store.readAll({ city: "all" })).rows;
      if (rows.some((row) => existing.some((old) => old.id === row.id && old.kind !== kind))) {
        return { written: 0, failed: true };
      }
      return replace(kind, rows, generatedAt);
    };
    const event = {
      id: "123", name: "Show", url: "https://www.ticketmaster.co.uk/event/123",
      dates: { start: { dateTime: "2026-08-25T19:00:00Z" } },
      _embedded: { venues: [{ name: "Jazz Cafe", location: { latitude: "51.5392", longitude: "-0.1426" } }] },
    };
    const row = (segment: string) => mapTicketmasterEvent({
      ...event, classifications: [{ segment: { name: segment } }],
    }, { observedAt: GENERATED })!;
    let current = row("Arts & Theatre");
    const options = {
      now: NOW, store,
      providers: [{ name: "ticketmaster", isConfigured: () => true, fetchRefresh: async () => [current] }],
      loadVenueMatchIndex: async () => buildOutVenueMatchIndex([LEXINGTON]),
    };
    expect((await refreshOfficialWhatsOnListings(options)).ok).toBe(true);
    expect((await store.readAll({ city: "all" })).rows.map((item) => item.kind)).toEqual(["event"]);
    current = row("Music");
    expect((await refreshOfficialWhatsOnListings(options)).ok).toBe(true);
    expect((await store.readAll({ city: "all" })).rows.map((item) => item.kind)).toEqual(["music"]);
  });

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

  it("preserves a city with no index while refreshing other cities", async () => {
    const store = memoryStore();
    const oldManchester = { ...eventRow("old-manchester"), lat: 53.4766, lng: -2.2475, venueId: "venue-old" };
    await store.replaceKind("event", [oldManchester], GENERATED);
    const result = await refreshOfficialWhatsOnListings({
      now: NOW, store,
      providers: [{ name: "ticketmaster", isConfigured: () => true, fetchRefresh: async () => [
        { ...eventRow("new-manchester"), lat: 53.4766, lng: -2.2475 },
        { ...eventRow("new-london"), lat: 51.5392, lng: -0.1426 },
        { ...eventRow("new-brighton"), lat: 50.823, lng: -0.138 },
      ] }],
      loadVenueMatchIndex: async (city) => city === "manchester" ? null : buildOutVenueMatchIndex([LEXINGTON]),
    });
    expect(result.ok).toBe(false);
    expect(result.providers[0]?.matchStatus).toBe("unavailable");
    expect((await store.readAll({ city: "all" })).rows.map((row) => row.id).sort()).toEqual(["new-brighton", "new-london", "old-manchester"]);
  });

  it("replaces Ticketmaster rows only inside the 14-day window", async () => {
    const store = memoryStore();
    const inside = { ...eventRow("inside"), startsAt: "2026-09-01T19:00:00Z" };
    const outside = { ...eventRow("outside"), startsAt: "2026-09-10T19:00:00Z" };
    await store.replaceKind("event", [inside, outside], GENERATED);
    let requested: { startMs: number; endMs: number } | undefined;
    await refreshOfficialWhatsOnListings({ now: NOW, store, providers: [{ name: "ticketmaster", isConfigured: () => true, fetchRefresh: async ({ window }) => { requested = window; return []; } }] });
    expect(requested).toEqual({ startMs: Date.parse("2026-08-23T23:00:00Z"), endMs: Date.parse("2026-09-07T22:59:59Z") });
    expect((await store.readAll({ city: "all" })).rows.map((row) => row.id)).toEqual(["outside"]);
  });

  it("removes explicitly private Luma events while preserving unseen events", async () => {
    const store = memoryStore();
    const luma = (id: string) => ({ ...eventRow(id), source: { label: "Luma", url: `https://luma.com/${id}` } });
    await store.replaceKind("event", [luma("private"), luma("unseen")], GENERATED);
    await refreshOfficialWhatsOnListings({ now: NOW, store, providers: [{ name: "luma", isConfigured: () => true, fetchRefresh: async () => ({ rows: [], privateIds: ["private"] }) }] });
    expect((await store.readAll({ city: "all" })).rows.map((row) => row.id)).toEqual(["unseen"]);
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
        { name: "luma", isConfigured: () => true, fetchRefresh: async () => ({ rows: [], privateIds: ["private"] }) },
      ],
      loadVenueMatchIndex: async () => buildOutVenueMatchIndex([LEXINGTON]),
    });
    expect(attempts).toEqual(["event", "music"]);
    expect(result.ok).toBe(false);
    expect((await store.readAll({ city: "all" })).rows.map((row) => row.id)).toEqual(
      failedKind === "music" ? [] : ["private", "gig"],
    );
  });

  it("keeps provider music and sport beside the kind refreshers' own rows", async () => {
    const store = memoryStore();
    const gig = { ...eventRow("tm-gig"), kind: "music" as const };
    const result = await refreshWhatsOnListings({
      now: NOW,
      store,
      providers: [
        {
          name: "ticketmaster",
          isConfigured: () => true,
          fetchTonight: async () => [gig],
        },
      ],
      refreshers: {
        quiz: async () => [],
        deal: async () => [],
        music: async () => [kindRow("music")],
        sport: async () => [],
      },
    });

    expect(result.ok).toBe(true);
    const music = (await store.readAll()).rows.filter((row) => row.kind === "music");
    expect(music.map((row) => row.id).sort()).toEqual(["music-1", "tm-gig"]);
  });
});

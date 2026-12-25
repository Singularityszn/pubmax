import { describe, expect, it } from "vitest";

import {
  currentOwnSiteRows,
  mapTicketmasterEvent,
  toIsoInstant,
} from "@/lib/whatson/eventNormalise.mjs";
import { buildVenueResolverIndex, resolveVenueId } from "../scripts/whatson/resolveVenueId.mjs";
import { isValidWhatsOnRow } from "@/lib/whatsOn";

const observedAt = "2026-07-18T09:00:00.000Z";
const now = Date.parse(observedAt);

// A canonical venue index with one pub the events can resolve against (name +
// coincident coordinates give the resolver its proximity confirmation).
const venueIndex = buildVenueResolverIndex([
  {
    pub_name: "The Dublin Castle",
    address: "94 Parkway, London NW1 7AN",
    latitude: 51.5395,
    longitude: -0.1427,
  },
]);

// --- Ticketmaster fixtures ---------------------------------------------------

const tmMusicAtKnownPub = {
  id: "tm-1",
  name: "Indie Night Live",
  url: "https://www.ticketmaster.co.uk/event/tm-1",
  dates: { start: { dateTime: "2026-07-18T20:00:00Z" } },
  classifications: [{ segment: { name: "Music" }, genre: { name: "Rock" } }],
  priceRanges: [{ currency: "GBP", min: 12.5, max: 18 }],
  _embedded: {
    venues: [
      {
        name: "The Dublin Castle",
        postalCode: "NW1 7AN",
        address: { line1: "94 Parkway" },
        location: { latitude: "51.5395", longitude: "-0.1427" },
      },
    ],
  },
};

const tmSportsUnmatchedVenue = {
  id: "tm-2",
  name: "London Lions Basketball",
  url: "https://www.ticketmaster.co.uk/event/tm-2",
  dates: { start: { localDate: "2026-07-18", localTime: "19:30:00" } },
  classifications: [{ segment: { name: "Sports" } }],
  _embedded: { venues: [{ name: "Copper Box Arena", location: { latitude: "51.545", longitude: "-0.017" } }] },
};

describe("mapTicketmasterEvent", () => {
  it("maps a Music event at a known pub to a valid music row with provenance, price, and a resolved venueId", () => {
    const row = mapTicketmasterEvent(tmMusicAtKnownPub, { observedAt, venueIndex, resolveVenue: resolveVenueId });
    expect(row).not.toBeNull();
    expect(row).toMatchObject({
      kind: "music",
      placeName: "The Dublin Castle",
      title: "Indie Night Live",
      startsAt: "2026-07-18T20:00:00.000Z",
      source: { label: "Ticketmaster", url: "https://www.ticketmaster.co.uk/event/tm-1" },
      confidence: "listed",
      priceGbp: 12.5,
      detail: "Rock",
    });
    expect(row!.venueId).toBeTruthy();
    expect(isValidWhatsOnRow(row as unknown, now)).toBe(true);
  });

  it("maps a Sports event and still lists it when the venue is unmatched (no venueId, but valid row)", () => {
    const row = mapTicketmasterEvent(tmSportsUnmatchedVenue, { observedAt, venueIndex, resolveVenue: resolveVenueId });
    expect(row).not.toBeNull();
    expect(row!.kind).toBe("sport");
    expect(row!.placeName).toBe("Copper Box Arena");
    expect(row!.venueId).toBeUndefined();
    expect(isValidWhatsOnRow(row as unknown, now)).toBe(true);
  });
});

describe("toIsoInstant", () => {

  it("interprets a bare wall-clock time in Europe/London (BST in July)", () => {
    expect(toIsoInstant("2026-07-18 20:30:00")).toBe("2026-07-18T19:30:00.000Z");
  });
});

describe("held own-site rows", () => {
  const valid = {
    id: "own-site-valid",
    placeName: "The Crown",
    kind: "quiz",
    startsAt: "2026-08-16T19:00:00Z",
    title: "Pub quiz",
    source: { label: "The Crown website", url: "https://crown.example/" },
    observedAt: "2026-08-15T09:00:00Z",
    confidence: "listed",
  };

  it("rejects malformed held rows before the writer sorts them", () => {
    const held = [
      valid,
      { ...valid, id: "own-site-no-start", startsAt: undefined, endsAt: "2026-08-16T22:00:00Z" },
      { ...valid, id: "own-site-number-start", startsAt: 12, endsAt: "2026-08-16T22:00:00Z" },
      { ...valid, id: "own-site-no-source", source: undefined },
      { ...valid, id: "own-site-future-observation", observedAt: "2026-08-17T09:00:00Z" },
      { ...valid, id: "own-site-date-only", startsAt: undefined, startsDate: "2026-08-16" },
      null,
    ] as (typeof valid)[];
    expect(currentOwnSiteRows(held, Date.parse("2026-08-15T10:00:00Z"))).toEqual([valid]);
  });

  it.each(["quiz", "deal"])("uses the exact stated %s end with no extra grace", (kind) => {
    const row = { ...valid, kind, endsAt: "2026-08-16T20:00:00Z" };
    expect(currentOwnSiteRows([row], Date.parse("2026-08-16T19:59:59Z"))).toEqual([row]);
    expect(currentOwnSiteRows([row], Date.parse("2026-08-16T20:00:00Z"))).toEqual([]);
  });
});

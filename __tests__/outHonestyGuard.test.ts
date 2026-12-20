import { readFileSync } from "node:fs";
import { groupVenuePrices } from "@/lib/venues";
import { describe, expect, it } from "vitest";

import {
  attachOutVenues,
  buildOutVenueMatchIndex,
  matchOutRowVenue,
} from "@/lib/out/venueMatch";
import { mergeTonightListingRows } from "@/lib/tonightOutListings";
import type { VenueRef } from "@/lib/venueIndex";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { defined } from "@/__tests__/helpers/defined";

const ABBA_ARENA: VenueRef = {
  id: "venue-16cduf6",
  name: "ABBA Arena",
  kind: "bar",
  borough: "Newham",
  lat: 51.5331758,
  lng: -0.0131831,
};

const NEW_CROSS_INN_LONDON: VenueRef = {
  id: "venue-6tjmcd",
  name: "New Cross Inn",
  borough: "Lewisham",
  lat: 51.475767295,
  lng: -0.037148763,
};

const LEXINGTON: VenueRef = {
  id: "venue-1137z1c",
  name: "The Lexington",
  borough: "Islington",
  lat: 51.5326,
  lng: -0.1119,
};

const SLIM_INDEX = buildOutVenueMatchIndex([ABBA_ARENA, NEW_CROSS_INN_LONDON, LEXINGTON]);

const NOW = Date.parse("2026-10-01T17:00:00.000Z");
const TONIGHT_START = new Date(NOW + 2 * 60 * 60_000).toISOString();

function ticketRow(
  partial: Partial<WhatsOnRow> & Pick<WhatsOnRow, "id" | "title" | "placeName">,
): WhatsOnRow {
  return {
    kind: "event",
    startsAt: TONIGHT_START,
    source: {
      label: "Ticketmaster",
      url: "https://www.ticketmaster.co.uk/event/example",
    },
    observedAt: "2026-10-01T09:00:00.000Z",
    confidence: "listed",
    sourceId: partial.id,
    ...partial,
  };
}

const SIX_VAUDEVILLE = ticketRow({
  id: "events-tm-six-vaudeville",
  title: "SIX",
  placeName: "Vaudeville Theatre",
  lat: 51.5112,
  lng: -0.1223,
});

const NEW_CROSS_WREX = ticketRow({
  id: "events-tm-new-cross-wrex",
  title: "Live at New Cross Inn",
  placeName: "New Cross Inn",
  lat: 53.0465,
  lng: -2.9935,
});

const ABBA_VOYAGE = ticketRow({
  id: "events-tm-abba-voyage",
  title: "ABBA Voyage",
  placeName: "ABBA Arena",
  lat: ABBA_ARENA.lat,
  lng: ABBA_ARENA.lng,
});

describe("out honesty guard — request-time matching", () => {
  it("keeps SIX at the Vaudeville Theatre unmatched", () => {
    expect(matchOutRowVenue(SIX_VAUDEVILLE, SLIM_INDEX)).toBeNull();
    const attached = attachOutVenues([SIX_VAUDEVILLE], SLIM_INDEX);
    expect(defined(attached.rows[0]).venueId).toBeUndefined();
    expect(attached.unmatched).toBe(1);
  });

  it("keeps New Cross Inn (Wrex) unmatched until a real London pub match exists", () => {
    expect(matchOutRowVenue(NEW_CROSS_WREX, SLIM_INDEX)).toBeNull();
    const attached = attachOutVenues([NEW_CROSS_WREX], SLIM_INDEX);
    expect(defined(attached.rows[0]).venueId).toBeUndefined();
  });

  it("does not call an arena bar a pub when its name and coordinates match", () => {
    expect(matchOutRowVenue(ABBA_VOYAGE, SLIM_INDEX)).toBeNull();
    const wrongCoords = { ...ABBA_VOYAGE, lat: 51.5, lng: 0 };
    expect(matchOutRowVenue(wrongCoords, SLIM_INDEX)).toBeNull();
  });
});

describe("out honesty guard — no map pin for unmatched listings", () => {
  it("keeps unmatched Ticketmaster theatre rows off the Tonight pub surface", () => {
    const attached = attachOutVenues(
      [SIX_VAUDEVILLE, NEW_CROSS_WREX, ABBA_VOYAGE],
      SLIM_INDEX,
    );
    const merged = mergeTonightListingRows([], attached.rows, NOW, "ready");
    expect(merged.map((row) => row.id)).toEqual([]);
  });
});

describe("the published arena bar on the pub listing boundary", () => {
  it("keeps both generated and hydrated arena bars unmatched to a pub", () => {
    const slim = JSON.parse(readFileSync("public/data/venues_slim.json", "utf8")).rows;
    const raw = JSON.parse(readFileSync("public/data/pint_prices_app_dataset.json", "utf8"));
    const full = groupVenuePrices(raw).find((venue) => venue.id === "venue-16cduf6");
    const arena = slim.find((venue: { id: string }) => venue.id === "venue-16cduf6");
    expect(full?.kind).toBe("bar");
    expect(arena.kind).toBe("bar");
    const attached = attachOutVenues([ABBA_VOYAGE], buildOutVenueMatchIndex([arena]));
    expect(attached.rows[0]?.venueId).toBeUndefined();
  });
});

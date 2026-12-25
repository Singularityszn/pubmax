import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { buildOutResponse } from "@/lib/out/loadOut";

import {
  OUT_PINT_BEFORE_MAX_WALK_MINUTES,
  OUT_VENUE_MATCH_PROXIMITY_METERS,
  attachOutVenues,
  attachPintBefore,
  buildOutVenueMatchIndex,
  matchOutRowVenue,
  type OutPricedPub,
} from "@/lib/out/venueMatch";
import type { VenueRef } from "@/lib/venueIndex";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { defined } from "@/__tests__/helpers/defined";

// The request-time matcher over the slim venue index. It is the SAME matcher
// the build-time refresh runs (scripts/whatson/resolveVenueId.mjs), fed an
// index built from the slim rows the server already holds. A normalised-name
// match resolves only when exactly one candidate is proximity-confirmed within
// 75 m; zero or several confirmed candidates resolve to nothing.

const LEXINGTON: VenueRef = {
  id: "venue-1137z1c",
  name: "The Lexington",
  borough: "Islington",
  lat: 51.5326,
  lng: -0.1119,
};

const DUBLIN_CASTLE: VenueRef = {
  id: "venue-1d1tez",
  name: "The Dublin Castle",
  borough: "Camden",
  lat: 51.5397,
  lng: -0.1429,
};

// Two same-name Windmills: the slim index carries no address, so proximity
// alone must not choose between identities with the same name.
const WINDMILL_BRIXTON: VenueRef = {
  id: "venue-pmqf8u",
  name: "The Windmill",
  borough: "Lambeth",
  lat: 51.4553,
  lng: -0.1215,
};
const WINDMILL_SOHO: VenueRef = {
  id: "venue-lm7rmo",
  name: "The Windmill",
  borough: "Westminster",
  lat: 51.5127,
  lng: -0.1367,
};

function liveRow(overrides: Partial<WhatsOnRow> = {}): WhatsOnRow {
  return {
    id: "events-tm-live-1",
    placeName: "The Lexington",
    kind: "music",
    startsAt: "2026-08-16T19:30:00.000Z",
    title: "Live band night",
    source: { label: "Ticketmaster", url: "https://www.ticketmaster.co.uk/event/1" },
    observedAt: "2026-08-16T09:00:00.000Z",
    confidence: "listed",
    sourceId: "tm-1",
    lat: 51.5326,
    lng: -0.1119,
    ...overrides,
  };
}

const index = buildOutVenueMatchIndex([LEXINGTON, DUBLIN_CASTLE, WINDMILL_BRIXTON, WINDMILL_SOHO]);

describe("matchOutRowVenue", () => {
  it("refuses a name match whose coordinates sit past the proximity floor", () => {
    // About 1.1 km north of the pub: a different Lexington, or a bad geocode.
    expect(matchOutRowVenue(liveRow({ lat: 51.5426 }), index)).toBeNull();
    expect(OUT_VENUE_MATCH_PROXIMITY_METERS).toBe(75);
  });

  it("refuses a row that carries no coordinates, because a bare name is a guess", () => {
    expect(matchOutRowVenue(liveRow({ lat: undefined, lng: undefined }), index)).toBeNull();
  });

  it("refuses every same-name collision even when one candidate is nearby", () => {
    expect(
      matchOutRowVenue(liveRow({ placeName: "The Windmill", lat: 51.4553, lng: -0.1215 }), index),
    ).toBeNull();
    expect(
      matchOutRowVenue(liveRow({ placeName: "The Windmill", lat: 51.5, lng: -0.13 }), index),
    ).toBeNull();
  });
});

describe("attachOutVenues", () => {
  it("leaves a row the refresh already matched alone", () => {
    const bundled = liveRow({
      venueId: DUBLIN_CASTLE.id,
      placeName: "The Dublin Castle",
      lat: undefined,
      lng: undefined,
    });
    const result = attachOutVenues([bundled], index);
    expect(result.rows[0]).toBe(bundled);
    expect(result.matchedAtRequest).toBe(0);
    expect(result.unmatched).toBe(0);
  });

  it("does not label an arena as a pub using another listed pub's id", () => {
    const arena = liveRow({ venueId: LEXINGTON.id, placeName: "ABBA Arena" });
    const result = attachOutVenues([arena], index);

    expect(defined(result.rows[0]).venueId).toBeUndefined();
    expect(defined(result.rows[0]).placeName).toBe("ABBA Arena");
    expect(result.unmatched).toBe(1);
    expect(result.matchedAtRequest).toBe(0);
  });
});

describe("attachPintBefore", () => {
  // A Ticketmaster theatre is never a pub, so it keeps its listing and gains
  // the nearest pub we hold a dated, sourced pint price for.
  const theatre = liveRow({
    id: "events-tm-theatre",
    placeName: "Lyric Theatre Hammersmith",
    kind: "event",
    lat: 51.4929,
    lng: -0.2268,
  });
  const near: OutPricedPub = {
    venueId: "venue-near",
    name: "The Near Arms",
    lat: 51.4935,
    lng: -0.2268,
    priceGbp: 5.4,
    priceSource: "Pint Prices",
    priceObservedAt: "2026-11-09",
  };
  const nearer: OutPricedPub = { ...near, venueId: "venue-nearer", name: "The Nearer", lat: 51.4931 };
  const far: OutPricedPub = { ...near, venueId: "venue-far", name: "Far Away", lat: 51.53 };

  it("pairs an unmatched event with the nearest priced pub and its walk", () => {
    const [paired] = attachPintBefore([theatre], [far, near, nearer]);
    expect(defined(paired).pintBefore).toEqual({
      venueId: "venue-nearer",
      name: "The Nearer",
      priceGbp: 5.4,
      priceSource: "Pint Prices",
      priceObservedAt: "2026-11-09",
      walkMinutes: 1,
    });
    expect(theatre.pintBefore).toBeUndefined();
  });

  it("leaves an event out of reach when no priced pub is a short walk away", () => {
    const [alone] = attachPintBefore([theatre], [far]);
    expect(defined(alone).pintBefore).toBeUndefined();
    expect(OUT_PINT_BEFORE_MAX_WALK_MINUTES).toBe(10);
  });

  it("never pairs a pub whose price has no source", () => {
    const unsourced = { ...nearer, priceSource: " " };
    const [paired] = attachPintBefore([theatre], [unsourced, near]);
    expect(defined(paired).pintBefore?.venueId).toBe("venue-near");
  });

  it("never suggests a bar the public cannot walk into", () => {
    const union = { ...nearer, name: "The Three Tuns - LSE Student Union" };
    const [paired] = attachPintBefore([theatre], [union, near]);
    expect(defined(paired).pintBefore?.venueId).toBe("venue-near");
  });
});

describe("buildOutResponse pairs a pint before", () => {
  it("carries the nearest priced pub on an unmatched Ticketmaster event", async () => {
    const theatre = liveRow({ id: "events-tm-soho", placeName: "Soho Theatre", kind: "event", lat: 51.5146, lng: -0.1314 });
    const pub: OutPricedPub = {
      venueId: "venue-dean-street",
      name: "The Dean Street Arms",
      lat: 51.5142,
      lng: -0.1316,
      priceGbp: 6.2,
      priceSource: "Pint Prices",
      priceObservedAt: "2026-08-10",
    };
    const body = await buildOutResponse(
      { city: "london", day: "today" },
      {
        now: Date.parse("2026-08-16T12:00:00.000Z"),
        loadBaseline: () => [theatre],
        liveProviders: [],
        loadVenueMatchIndex: async () => buildOutVenueMatchIndex([LEXINGTON], undefined, [pub]),
      },
    );
    expect(defined(body.events[0]).venueId).toBeUndefined();
    expect(defined(body.events[0]).pintBefore).toMatchObject({ venueId: "venue-dean-street", priceGbp: 6.2 });
  });
});

import { describe, expect, it } from "vitest";

import { priceBucket, pubsToGeoJSON } from "@/lib/mapGeoJson";
import type { Venue } from "@/lib/venues";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { summariseWhatsOnByVenue } from "@/lib/whatsOnBadges";

function eventRow(overrides: Partial<WhatsOnRow> = {}): WhatsOnRow {
  return {
    id: "events-tm-1",
    placeName: "A Basement",
    kind: "event",
    startsAt: "2026-08-16T21:00:00.000Z",
    title: "Warehouse Night",
    priceGbp: 12,
    source: { label: "Ticketmaster", url: "https://www.ticketmaster.co.uk/event/1" },
    observedAt: "2026-08-16T09:00:00.000Z",
    confidence: "listed",
    sourceId: "1",
    ...overrides,
  };
}

describe("event ticket price stays off price lanes", () => {
  const TICKETED_VENUE_ID = "venue-ticketed";

  function ticketedEventRow(): WhatsOnRow {
    return eventRow({
      id: "events-tm-ticketed",
      venueId: TICKETED_VENUE_ID,
      placeName: "The Ticketed Arms",
      priceGbp: 12,
      source: { label: "Ticketmaster", url: "https://www.ticketmaster.co.uk/event/9" },
    });
  }

  function ticketedVenue(): Venue {
    return {
      id: TICKETED_VENUE_ID,
      name: "The Ticketed Arms",
      address: "Somewhere",
      latitude: 51.5,
      longitude: -0.1,
      kind: "pub",
      primaryBorough: "Southwark",
      visibleBoroughs: [],
      prices: [],
      cheapestPrice: null,
      cheapestPint: "",
      averagePrice: null,
      hasStory: false,
      latestContributorPrice: null,
      latestContributorAt: null,
      amenities: {
        food: false,
        cocktails: false,
        beerGarden: false,
        liveSports: false,
        liveMusic: false,
        pubQuiz: false,
        darts: false,
        pool: false,
        happyHour: false,
        karaoke: false,
        nonAlcoholic: false,
      },
      website: "",
    } as unknown as Venue;
  }

  it("keeps ticket prices off the map pin and its price band", () => {
    const row = ticketedEventRow();
    expect(row.priceGbp).toBe(12);

    // summariseWhatsOnByVenue is the ONE adapter from a WhatsOnRow to the map.
    // Whatever it carries, it may not carry a figure.
    const whatsOnByVenue = summariseWhatsOnByVenue([row]);
    expect(whatsOnByVenue.get(TICKETED_VENUE_ID)?.heroKind).toBe("event");
    expect(JSON.stringify([...whatsOnByVenue.values()])).not.toContain("12");

    // The pin built from that same summary: no band, no printed figure.
    const features = pubsToGeoJSON(
      [ticketedVenue()],
      new Map(),
      null,
      null,
      whatsOnByVenue,
    ).features;
    const props = features[0]?.properties as Record<string, unknown>;
    expect(props.whatsOn).toBe("event");
    expect(props.bucket).toBe(priceBucket(null));
    expect(props.priceLabel).toBeUndefined();
  });
});

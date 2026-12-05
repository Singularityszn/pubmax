import { describe, expect, it } from "vitest";

import { buildLandingPubCard } from "@/lib/landingPubCard";
import type { Venue } from "@/lib/venues";

// The landing's one real pub is built from data alone: a listed price from
// the priced index, with a publisher only when the row names one. No figure is
// invented when nothing qualifies, and no archive row is needed.

const NOW = Date.UTC(2026, 8, 3, 12);

function venue(
  id: string,
  name: string,
  price: number | null,
  pubUrl = "https://www.pint-prices.com/pub/x",
  readAt = "2026-07-03T11:15:56+00:00",
): Venue {
  return {
    id,
    name,
    address: "1 Test Street",
    latitude: 51.5,
    longitude: -0.1,
    primaryBorough: "City of London",
    visibleBoroughs: ["City of London"],
    prices: [
      {
        app_price_id: id,
        pub_name: name,
        pint_name: "PRAVHA",
        price_gbp: price,
        price_text: price === null ? "" : `£${price}`,
        address: "1 Test Street",
        latitude: 51.5,
        longitude: -0.1,
        boroughs_visible: "City of London",
        boroughs_raw_embedded_non_anomaly: "",
        boroughs_raw_embedded_site_anomaly: "",
        primary_borough: "City of London",
        rank_visible_borough: "",
        estimated_average_price_text: "",
        pub_url: pubUrl,
        scraped_at_values: readAt,
        constructed_pub_url: "",
        borough_urls: "",
        phone_number: "",
        email: "",
        website: "",
        booking_link: "",
        image_url: "",
        description: "",
        comment: "",
        food: "",
        cocktails: "",
        beer_garden: "",
        live_sports: "",
        live_music: "",
        pub_quiz: "",
        darts: "",
        pool: "",
        happy_hour: "",
        karaoke: "",
        cool: "",
        source_datasets: "test",
        source_row_count: 1,
        has_visible_borough_row: true,
        has_raw_embedded_map_row: false,
        has_individual_pub_page_row: false,
      } as Venue["prices"][number],
    ],
    cheapestPrice: price,
    cheapestPint: "PRAVHA",
    averagePrice: price,
    hasStory: false,
    latestContributorPrice: null,
    latestContributorAt: null,
    amenities: {
      food: false, cocktails: false, beerGarden: false, liveSports: false, liveMusic: false,
      pubQuiz: false, darts: false, pool: false, happyHour: false, karaoke: false, nonAlcoholic: false,
    },
    website: "",
    bookingLink: "",
  } as Venue;
}

const STATION = {
  chanceryLane: { name: "Chancery Lane", lat: 51.5185, lng: -0.1111, zone: 1 },
  sutton: { name: "Sutton", lat: 51.3596, lng: -0.1913, zone: 5 },
} as const;
const STATIONS = Object.values(STATION);

/** The venue standing a few doors from a station. */
function at(base: Venue, station: { lat: number; lng: number }): Venue {
  return { ...base, latitude: station.lat + 0.0005, longitude: station.lng + 0.0005 };
}

describe("landing pub card", () => {
  it("builds the card from the listed price and its publisher, with no archive row", () => {
    const card = buildLandingPubCard(
      [venue("venue-eltcmh", "The Blackfriar", 6.5)],
      { now: NOW, stations: STATIONS },
    );
    expect(card).toEqual({
      id: "venue-eltcmh",
      name: "The Blackfriar",
      area: "City of London",
      primaryBorough: "City of London",
      station: { name: "Chancery Lane", zone: 1 },
      priceGbp: 6.5,
      pintName: "a pint of Pravha",
      // One pub is under the drink-brand floor, so the pint stays plain text.
      drinkHref: null,
      // The house publisher label for that host (lib/drinks.ts), never the URL.
      publisher: { label: "Pint Prices", url: "https://www.pint-prices.com/pub/x" },
      // The day the publisher's own row was read, kept with the card.
      observedOn: "2026-07-03",
      // lib/priceTier.ts: a published price with a public page inside its window.
      standing: "listed",
      mapHref: "/map?sel=venue-eltcmh",
    });
  });

  it("anchors on the cheapest listed pint, whatever its read day", () => {
    const venues = [
      venue("venue-fresh", "Fresh Arms", 3.2, undefined, "2026-08-20T12:00:00Z"),
      venue("venue-stale", "Stale Tavern", 6.5, undefined, "2026-03-20T12:00:00Z"),
      venue("venue-mid", "Middle Arms", 5, undefined, "2026-05-01T12:00:00Z"),
    ];
    const card = buildLandingPubCard(venues, { now: NOW, stations: STATIONS });
    expect(card?.id).toBe("venue-fresh");
    expect(card?.priceGbp).toBe(3.2);
  });

  it("puts a lager first, and keeps other pints when no lager qualifies", () => {
    const ale = (base: Venue): Venue => ({ ...base, cheapestPint: "London Pride" });
    const cheaperAle = ale(venue("venue-ale", "Ale House", 4, undefined, "2026-01-01T12:00:00Z"));
    const lager = venue("venue-lager", "Lager Arms", 5, undefined, "2026-06-01T12:00:00Z");
    expect(buildLandingPubCard([cheaperAle, lager], { now: NOW, stations: STATIONS })?.id).toBe("venue-lager");
    expect(buildLandingPubCard([cheaperAle], { now: NOW, stations: STATIONS })?.id).toBe("venue-ale");
  });

  it("leads with Zone 1: a cheaper pub further out never takes the card", () => {
    // Live on 11 Nov 2026 the card was a £2.43 pint in Sutton, and the UK card
    // above it was a £2.43 pint in Kingsbury. The London story starts in town.
    const venues = [
      at(venue("venue-sutton", "The Moon on the Hill", 2.43), STATION.sutton),
      at(venue("venue-holborn", "Holborn Arms", 4.1), STATION.chanceryLane),
    ];
    const card = buildLandingPubCard(venues, { now: NOW, stations: STATIONS });
    expect(card?.id).toBe("venue-holborn");
    expect(card?.station).toEqual({ name: "Chancery Lane", zone: 1 });
  });

  it("chooses no card rather than leave Zone 1 when no Zone 1 pub qualifies", () => {
    const card = buildLandingPubCard(
      [at(venue("venue-sutton", "The Moon on the Hill", 2.43), STATION.sutton)],
      { now: NOW, stations: STATIONS },
    );
    expect(card).toBeNull();
  });

  it("ranks by the lower price, then the name", () => {
    // A £6.30 pint must not lead over a £4.80 one.
    const venues = [
      venue("venue-dear", "Abbey Arms", 6.3),
      venue("venue-cheap", "Zetland Arms", 4.8),
      venue("venue-same", "Bell", 4.8),
    ];
    expect(buildLandingPubCard(venues, { now: NOW, stations: STATIONS })?.id).toBe("venue-same");
    expect(buildLandingPubCard(venues.slice(0, 2), { now: NOW, stations: STATIONS })?.id).toBe("venue-cheap");
  });

  it("prefers a listed figure, then breaks a price tie on the name", () => {
    const venues = [
      // The cheapest, but past its window, so it cannot stand as listed.
      venue("venue-expired", "Expired Arms", 2.5, undefined, "2024-01-01T12:00:00Z"),
      venue("venue-b", "Bell", 3),
      venue("venue-a", "Anchor", 3),
    ];
    const card = buildLandingPubCard(venues, { now: NOW, stations: STATIONS });
    expect(card?.id).toBe("venue-a");
    expect(card?.standing).toBe("listed");
    expect(card?.publisher).not.toBeNull();
  });

  it("keeps display locality separate from canonical borough", () => {
    const card = buildLandingPubCard(
      [{
        ...venue("venue-hatton", "The Sir Christopher Hatton", 6.5),
        primaryBorough: "Camden",
        locality: "Hatton Garden",
      }],
      { now: NOW, stations: STATIONS },
    );

    expect(card).toMatchObject({
      area: "Hatton Garden",
      primaryBorough: "Camden",
    });
  });

  it("chooses nothing rather than a pub missing a price", () => {
    expect(buildLandingPubCard([venue("venue-a", "Unpriced", null)], { now: NOW, stations: STATIONS })).toBeNull();
    expect(buildLandingPubCard([], { now: NOW, stations: STATIONS })).toBeNull();
  });

  it("chooses no card when the station table is empty", () => {
    expect(buildLandingPubCard(
      [venue("venue-a", "Central Arms", 5)],
      { now: NOW, stations: [] },
    )).toBeNull();
  });

  it("chooses no card when the row carries no publisher page", () => {
    const card = buildLandingPubCard(
      [venue("venue-a", "Quiet Arms", 5, "")],
      { now: NOW, stations: STATIONS },
    );
    expect(card).toBeNull();
  });

  it("lets a listed price expire: past a year the standing is none, the figure still prints", () => {
    // The dataset was collected this summer, but this row was last read in
    // 2024: its own day decides, not the collection day.
    const card = buildLandingPubCard(
      [venue("venue-a", "Old Menu", 5, "https://www.pint-prices.com/pub/x", "2024-01-01T12:00:00Z")],
      { now: NOW, stations: STATIONS },
    );
    expect(card?.standing).toBe("none");
    expect(card?.priceGbp).toBe(5);
  });
});

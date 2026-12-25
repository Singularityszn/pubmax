// ONE reading of "confirmed" (follow-up to #1440).
//
// Two modules were answering the same question from different evidence. The
// SERVER mints a confirmation over stored rows, where every drop carries its
// authority key. The BROWSER only ever sees the keys the public DTO publishes,
// and since #1440 an anonymous drop publishes none, because that key is a
// per-venue pseudonym and the same account's public drop at that pub carries
// the same key beside its real handle.
//
// So a pub the server had confirmed could still fail the browser's own
// corroboration re-derivation: the venue sheet read the minted confirmation and
// went green while the pin stayed grey over one pint. Conservative, and still
// two readings of one fact.
//
// `authoritativePriceDrop` (lib/venues.ts) is now the one reading: the minted
// confirmation first, the browser's re-derivation second and only as a
// fallback. These cases run the seam the way usePintDrops runs it - drops fold
// through `mergeVenueDrops`, the standing comes from `pintTrustFor`
// fed to `priceStandingFor`, and the pin is built by `pubsToGeoJSON`.

import { describe, expect, it } from "vitest";

import {
  type ConfirmableDrop,
} from "@/lib/pintDropConfirmation";
import { pintTrustFor } from "@/lib/pintTrust";
import { priceStandingFor } from "@/lib/priceTier";
import {
  authoritativePriceDrop,
  confirmedPriceDrop,
  corroboratedPriceDrop,
  mergeVenueDrops,
  provisionalPriceDrop,
  type Venue,
} from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-09-04T20:00:00.000Z");
const YESTERDAY = new Date(NOW - DAY_MS).toISOString();
const VENUE_ID = "venue-1vle947";

function venue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: VENUE_ID,
    name: "The Sir Christopher Hatton",
    address: "4 Leather Lane",
    latitude: 51.52,
    longitude: -0.11,
    primaryBorough: "Camden",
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
    bookingLink: "",
    imageUrl: "",
    description: "",
    dataQualityNotes: [],
    sourceDatasets: [],
    curation: {},
    kind: "pub",
    ...overrides,
  } as Venue;
}

function drop(overrides: Partial<ConfirmableDrop> = {}): ConfirmableDrop {
  return {
    id: "drop-1",
    drink: "Lager",
    priceGbp: 4.5,
    passedDownNote: "",
    provenance: "contributor",
    createdAt: YESTERDAY,
    handle: "tester",
    ...overrides,
  };
}

/** A confirmation minted `ageDays` ago, as the server writes it. */
function confirmation(ageDays = 1, confirmingDropId = "drop-2") {
  return {
    confirmationId: "conf-1",
    confirmedAt: new Date(NOW - ageDays * DAY_MS).toISOString(),
    basis: "second_reporter" as const,
    confirmingDropId,
  };
}

/** The pair the server confirmed: one anonymous drop that publishes no key. */
function confirmedPair(): ConfirmableDrop[] {
  return [
    drop({
      handle: "Anonymous",
      // The anonymous row's key stays server-side (#1440), so the browser is
      // handed the confirmation and nothing it could re-derive one from.
      confirmation: confirmation(),
    }),
    drop({
      id: "drop-2",
      handle: "second_drinker",
      authorityKey: "account-second",
      createdAt: new Date(NOW - 2 * DAY_MS).toISOString(),
      confirmation: confirmation(),
    }),
  ];
}

/** The same pair with BOTH rows anonymous: the browser sees no key at all. */
function anonymousPair(): ConfirmableDrop[] {
  return [
    drop({ handle: "Anonymous", confirmation: confirmation() }),
    drop({
      id: "drop-2",
      handle: "Anonymous",
      createdAt: new Date(NOW - 2 * DAY_MS).toISOString(),
      confirmation: confirmation(),
    }),
  ];
}

describe("the pin lane reads the server's confirmation", () => {
  it("takes a confirmed drop whose keys the browser never saw", () => {
    // The whole point: not one of these rows publishes an authority key, so the
    // browser's own corroboration finds nothing, and the confirmation still
    // speaks.
    const drops = anonymousPair();
    expect(corroboratedPriceDrop(drops)).toBeNull();
    expect(confirmedPriceDrop(drops, NOW)).not.toBeNull();
    expect(authoritativePriceDrop(drops, NOW)?.priceGbp).toBe(4.5);
  });
});

describe("what the confirmation lane still refuses", () => {
  it("leaves two unconfirmed drops with no keys provisional", () => {
    const drops = [
      drop({ handle: "tester" }),
      drop({
        handle: "second_drinker",
        createdAt: new Date(NOW - 2 * DAY_MS).toISOString(),
      }),
    ];
    expect(authoritativePriceDrop(drops, NOW)).toBeNull();
    expect(provisionalPriceDrop(drops, NOW)?.priceGbp).toBe(4.5);
    const [merged] = mergeVenueDrops([venue()], new Map([[VENUE_ID, drops]]), NOW);
    expect(defined(merged).latestContributorPrice).toBeNull();
    expect(defined(merged).cheapestPrice).toBeNull();
    expect(
      priceStandingFor({ confirmed: pintTrustFor(drops, NOW).confirmedPrice }).standing,
    ).toBe("none");
  });

  it("never lets a demo seed carry a confirmation onto the map", () => {
    const drops = anonymousPair().map((row) => ({ ...row, provenance: "demo" as const }));
    expect(confirmedPriceDrop(drops, NOW)).toBeNull();
    expect(authoritativePriceDrop(drops, NOW)).toBeNull();
  });

  it("selects the newest observation even when an older price was confirmed later", () => {
    const oldConfirmation = { ...confirmation(1), confirmationId: "old" };
    const newConfirmation = { ...confirmation(2), confirmationId: "new" };
    const drops = [
      drop({ id: "old-a", priceGbp: 5, createdAt: new Date(NOW - 10 * DAY_MS).toISOString(), confirmation: oldConfirmation }),
      drop({ id: "old-b", priceGbp: 5, createdAt: new Date(NOW - 9 * DAY_MS).toISOString(), confirmation: oldConfirmation }),
      drop({ id: "new-a", priceGbp: 7, createdAt: new Date(NOW - 4 * DAY_MS).toISOString(), confirmation: newConfirmation }),
      drop({ id: "new-b", priceGbp: 7, createdAt: new Date(NOW - 3 * DAY_MS).toISOString(), confirmation: newConfirmation }),
    ];
    expect(confirmedPriceDrop(drops, NOW)?.id).toBe("new-b");
    expect(authoritativePriceDrop(drops, NOW)?.priceGbp).toBe(7);
  });
});

describe("a verified submission and the held figure it supersedes (#3550)", () => {
  const pricierPair = () =>
    confirmedPair().map((row) => ({ ...row, priceGbp: 5.2, drink: "IPA" }));

  it("keeps an evidenced figure when the verified submission is higher", () => {
    // The row's own publisher and read day are evidence a reader can check.
    // The drinker's higher price does not disprove the cheaper listing, so
    // the cheaper-wins rule still applies.
    const evidenced = venue({
      cheapestPrice: 4.6,
      cheapestPint: "Lager",
      prices: [
        {
          pint_name: "Lager",
          price_gbp: 4.6,
          pub_url: "https://pint-prices.com/pub",
          scraped_at_values: "2026-08-01T12:00:00.000Z",
        } as unknown as Venue["prices"][number],
      ],
    });
    const [merged] = mergeVenueDrops([evidenced], new Map([[VENUE_ID, pricierPair()]]), NOW);
    expect(defined(merged).cheapestPrice).toBe(4.6);
    expect(defined(merged).cheapestPint).toBe("Lager");
    // The submission is still carried, dated, for the contributor lane.
    expect(defined(merged).latestContributorPrice).toBe(5.2);
  });

  it("still supersedes an evidenced figure when the verified submission is cheaper", () => {
    const evidenced = venue({
      cheapestPrice: 4.6,
      cheapestPint: "Lager",
      prices: [
        {
          pint_name: "Lager",
          price_gbp: 4.6,
          pub_url: "https://pint-prices.com/pub",
          scraped_at_values: "2026-08-01T12:00:00.000Z",
        } as unknown as Venue["prices"][number],
      ],
    });
    const drops = confirmedPair().map((row) => ({ ...row, priceGbp: 4.2 }));
    const [merged] = mergeVenueDrops([evidenced], new Map([[VENUE_ID, drops]]), NOW);
    expect(defined(merged).cheapestPrice).toBe(4.2);
  });
});

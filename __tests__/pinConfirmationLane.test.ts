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

import { pubsToGeoJSON } from "@/lib/mapGeoJson";
import type { VenueSignal } from "@/lib/venueSignal";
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

describe("authoritative price selection", () => {
  it("selects the newest qualifying pair in either direction", () => {
    const old = confirmedPair().map((row) => ({ ...row, priceGbp: 5 }));
    const newer = [
      drop({ id: "new-a", priceGbp: 7, authorityKey: "new-a", createdAt: new Date(NOW - 1000).toISOString() }),
      drop({ id: "new-b", priceGbp: 7, authorityKey: "new-b", createdAt: new Date(NOW - 2000).toISOString() }),
    ];
    expect(authoritativePriceDrop([...old, ...newer], NOW)?.priceGbp).toBe(7);
    const older = newer.map((row) => ({ ...row, createdAt: new Date(NOW - 3 * DAY_MS).toISOString() }));
    expect(authoritativePriceDrop([...old, ...older], NOW)?.priceGbp).toBe(5);
  });
});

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

const signals = new Map<string, VenueSignal>();
const pinFor = (v: Venue) =>
  pubsToGeoJSON([v], signals, null, null, null, null, null, null).features[0];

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

  it("paints that pub's figure on the pin and its price on the venue", () => {
    const [merged] = mergeVenueDrops(
      [venue()],
      new Map([[VENUE_ID, anonymousPair()]]),
      NOW,
    );
    expect(defined(merged).latestContributorPrice).toBe(4.5);
    expect(defined(merged).cheapestPrice).toBe(4.5);
    expect(defined(pinFor(defined(merged))).properties?.priceLabel).toBe("£4.50");
  });

  it("stands the standing green over it, through the one decider", () => {
    const drops = anonymousPair();
    const decision = priceStandingFor(
      { confirmed: pintTrustFor(drops, NOW).confirmedPrice },
    );
    expect(decision.standing).toBe("confirmed");
    expect(decision.priceGbp).toBe(4.5);
  });

  it("offers no provisional figure beside it: one pub, one price", () => {
    const drops = anonymousPair();
    expect(provisionalPriceDrop(drops, NOW)).toBeNull();
  });

  it("confirms an anonymous drop paired with a public one from a second account", () => {
    const drops = confirmedPair();
    const [merged] = mergeVenueDrops([venue()], new Map([[VENUE_ID, drops]]), NOW);
    expect(authoritativePriceDrop(drops, NOW)).not.toBeNull();
    expect(defined(merged).latestContributorPrice).toBe(4.5);
    expect(
      priceStandingFor({ confirmed: pintTrustFor(drops, NOW).confirmedPrice }).standing,
    ).toBe("confirmed");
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

  it("keeps the browser re-derivation as the fallback for pre-0140 rows", () => {
    // Nothing minted a confirmation over these, and they still paint, because
    // the fallback can only ever ADD a pub the confirmation lane is silent
    // about. Removing it would un-paint pins that are correct today.
    const drops = [
      drop({ handle: "tester", authorityKey: "account-tester" }),
      drop({
        handle: "second_drinker",
        authorityKey: "account-second",
        createdAt: new Date(NOW - 2 * DAY_MS).toISOString(),
      }),
    ];
    expect(confirmedPriceDrop(drops, NOW)).toBeNull();
    expect(authoritativePriceDrop(drops, NOW)?.priceGbp).toBe(4.5);
  });

  it("keeps an old confirmation on the map", () => {
    const drops = anonymousPair().map((row) => ({ ...row, confirmation: confirmation(400) }));
    expect(confirmedPriceDrop(drops, NOW)).not.toBeNull();
    expect(authoritativePriceDrop(drops, NOW)).not.toBeNull();
    expect(
      priceStandingFor({ confirmed: pintTrustFor(drops, NOW).confirmedPrice }).standing,
    ).toBe("confirmed");
  });

  it("never lets a demo seed carry a confirmation onto the map", () => {
    const drops = anonymousPair().map((row) => ({ ...row, provenance: "demo" as const }));
    expect(confirmedPriceDrop(drops, NOW)).toBeNull();
    expect(authoritativePriceDrop(drops, NOW)).toBeNull();
  });

  it("ignores an unpriced drop however it was confirmed", () => {
    const drops = anonymousPair().map((row) => ({ ...row, priceGbp: null }));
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

  it("takes the freshest confirmation when a pub holds two", () => {
    const older = confirmation(10, "drop-a2");
    const newer = { ...confirmation(1, "drop-b2"), confirmationId: "conf-2" };
    const drops = [
      drop({ id: "drop-a1", priceGbp: 4.5, createdAt: new Date(NOW - 4 * DAY_MS).toISOString(), confirmation: older }),
      drop({ id: "drop-a2", priceGbp: 4.5, createdAt: new Date(NOW - 4 * DAY_MS).toISOString(), confirmation: older }),
      drop({
        id: "drop-b1",
        priceGbp: 5.2,
        handle: "third_drinker",
        createdAt: new Date(NOW - 3 * DAY_MS).toISOString(),
        confirmation: newer,
      }),
      drop({
        id: "drop-b2",
        priceGbp: 5.2,
        handle: "fourth_drinker",
        createdAt: new Date(NOW - 3 * DAY_MS).toISOString(),
        confirmation: newer,
      }),
    ];
    expect(confirmedPriceDrop(drops, NOW)?.priceGbp).toBe(5.2);
    expect(pintTrustFor(drops, NOW).confirmedPrice?.priceGbp).toBe(5.2);
  });
});

describe("a verified submission and the held figure it supersedes (#3550)", () => {
  const pricierPair = () =>
    confirmedPair().map((row) => ({ ...row, priceGbp: 5.2, drink: "IPA" }));

  it("overwrites a held figure that shows no source and no read day, even when higher", () => {
    // The gazetteer-seed shape: a prices row with no pub_url and no read day,
    // so nothing a reader can check stands behind the figure.
    const seeded = venue({
      cheapestPrice: 4.6,
      cheapestPint: "Lager",
      prices: [
        {
          pint_name: "Lager",
          price_gbp: 4.6,
          pub_url: "",
        } as unknown as Venue["prices"][number],
      ],
    });
    const [merged] = mergeVenueDrops([seeded], new Map([[VENUE_ID, pricierPair()]]), NOW);
    expect(defined(merged).cheapestPrice).toBe(5.2);
    expect(defined(merged).cheapestPint).toBe("IPA");
    expect(defined(pinFor(defined(merged))).properties?.priceLabel).toBe("£5.20");
  });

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

  it("keeps a slim venue price with a publisher but no read day", () => {
    const listed = venue({ cheapestPrice: 4.6, cheapestPint: "Lager", prices: [], priceSource: "boombattlebar.com" });
    const [merged] = mergeVenueDrops([listed], new Map([[VENUE_ID, pricierPair()]]), NOW);
    expect(defined(merged).cheapestPrice).toBe(4.6);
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

describe("corroborated price selection", () => {
  it("keeps a corroborated pair when one report has a future date, and ranks that report last", () => {
    const future = drop({ id: "a", authorityKey: "key-a", createdAt: "2999-01-01T00:00:00Z" });
    const valid = drop({ id: "b", authorityKey: "key-b" });
    expect(corroboratedPriceDrop([future, valid], NOW)).toBe(valid);
  });

  it("selects the newest corroborated report in a large history", () => {
    const history = Array.from({ length: 20_000 }, (_, index) => drop({
      id: `drop-${index}`,
      drink: index === 19_999 ? "Beer" : "Guinness",
      authorityKey: index === 19_999 ? "second" : "first",
      createdAt: new Date(NOW - (index === 19_999 ? 1 : 2) * DAY_MS).toISOString(),
    }));
    expect(corroboratedPriceDrop(history, NOW)).toBe(history[19_999]);
  });
});

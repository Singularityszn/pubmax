import { describe, expect, it } from "vitest";

import { monthPublishBlocker } from "@/lib/pintIndexArchive";
import { buildLeagueTable, validatePintIndexSnapshot, type LondonBoroughName } from "@/lib/pintIndex";
import {
  buildPintIndexSnapshot,
  type IndexDropRow,
  type IndexVenueFact,
} from "@/lib/pintIndexBuilder";
import { LONDON_BOROUGH_CLASSIFIER_VERSION } from "@/lib/londonBoroughPoint.mjs";
import { defined } from "@/__tests__/helpers/defined";

const GENERATED_AT = "2026-09-30T09:00:00.000Z";
const SEEN_ON = "2026-09-02T20:00:00.000Z";
const CONFIRMED_ON = "2026-09-05T20:00:00.000Z";

const CLASSIFICATION = {
  version: LONDON_BOROUGH_CLASSIFIER_VERSION,
  method: "point_in_polygon" as const,
  sourceArtifact: "data/london_boroughs_simplified.json",
  licence: "Open Government Licence v3.0",
};

const VENUES = new Map<string, IndexVenueFact>([
  ["venue-crown", { name: "The Crown", lat: 51.54, lng: -0.14 }],
  ["venue-anchor", { name: "The Anchor", lat: 51.5, lng: -0.09 }],
]);

function confirmedDrop(overrides: Partial<IndexDropRow> & { id: string }): IndexDropRow {
  return {
    venueId: "venue-crown",
    priceGbp: 4.2,
    createdAt: SEEN_ON,
    confirmation: {
      confirmationId: "confirmation-1",
      confirmedAt: CONFIRMED_ON,
      basis: "moderator",
    },
    ...overrides,
  };
}

function build(
  drops: readonly IndexDropRow[],
  classify: (lat: number, lng: number) => LondonBoroughName | null = () => "Camden",
  bundle: Parameters<typeof buildPintIndexSnapshot>[0]["bundle"] = [],
  venues = VENUES,
  generatedAt = GENERATED_AT,
  mapPints: Parameters<typeof buildPintIndexSnapshot>[0]["mapPints"] = [],
) {
  return buildPintIndexSnapshot({
    drops,
    venues,
    classify,
    snapshotId: "london-pint-index-public-20260930-v1",
    generatedAt,
    classification: CLASSIFICATION,
    publisher: "PUBMAXX",
    dropUrl: (dropId) => `https://pubmaxxing.com/p/${dropId}`,
    licence: null,
    bundle,
    mapPints,
  });
}

describe("the September edition", () => {
  it("keeps the latest price across IDs only with matching name and location evidence", () => {
    const venues = new Map<string, IndexVenueFact>([
      ["a", { name: "The Three Bells", lat: 51.54, lng: -0.14, address: "12 High Street, NW1 1AB" }],
      ["b", { name: "3 Bells", lat: 51.541, lng: -0.14, address: "12 High St, NW11AB" }],
      ["c", { name: "Three Bells", lat: 51.54101, lng: -0.14 }],
      ["d", { name: "Three Bells", lat: 51.56, lng: -0.14, address: "NW1 1AB" }],
      ["e", { name: "The Anchor", lat: 51.541, lng: -0.14, address: "12 High St, NW1 1AB" }],
    ]);
    const drops = [...venues.keys()].map(venueId => confirmedDrop({
      id: venueId, venueId, ...(venueId === "b" ? { createdAt: "2026-09-19", priceGbp: 6 } : {}),
    }));
    const august = confirmedDrop({ id: "early", venueId: "a", createdAt: "2026-08-02" });
    for (const rows of [drops, [...drops].reverse()]) {
      const result = build([august, ...rows], undefined, [], venues);
      expect(result.duplicateVenueCount).toBe(2);
      expect(result.snapshot.observations).toHaveLength(4);
      expect(buildLeagueTable(result.snapshot)).toMatchObject([{ pubCount: 3, averageGbp: 4.8 }]);
      expect(result.snapshot.observations).toContainEqual(expect.objectContaining({
        sourceId: "drop-b", pricePence: 600, observedAt: "2026-09-19T00:00:00.000Z",
      }));
    }
  });

  it("can publish the last month without a newer price", () => {
    const built = build([confirmedDrop({ id: "a" })], undefined, [], VENUES, "2026-10-01T00:00:00Z");
    expect(built.snapshot.observationWindow?.end).toBe(SEEN_ON);
    expect(monthPublishBlocker("2026-09", built.snapshot, new Date("2026-10-01"))).toBeNull();
  });

  it("is non-empty as soon as one confirmation exists, and passes admission", () => {
    const built = build([confirmedDrop({ id: "drop-a" })]);

    expect(built.snapshot.status).toBe("published");
    expect(built.published).toBe(1);
    expect(validatePintIndexSnapshot(built.snapshot)).toMatchObject({ ok: true });

    const [source] = built.snapshot.sources;
    expect(source).toMatchObject({
      kind: "confirmed_pint_drop",
      reviewState: "confirmed",
      confirmationId: "confirmation-1",
      publisher: "PUBMAXX",
      sourceUrl: "https://pubmaxxing.com/p/drop-a",
    });

    const [observation] = built.snapshot.observations;
    expect(observation).toMatchObject({
      venueId: "venue-crown",
      pubName: "The Crown",
      boroughName: "Camden",
      boroughCode: "camden",
      pricePence: 420,
      sourceId: defined(source).id,
    });
  });

  it("dates a price to the night it was seen, never to the day it was confirmed", () => {
    const built = build([confirmedDrop({ id: "drop-a" })]);
    expect(built.snapshot.observations[0]?.observedAt).toBe(SEEN_ON);
    expect(built.snapshot.observations[0]?.observedAt).not.toBe(CONFIRMED_ON);
    expect(built.snapshot.observationWindow).toEqual({ start: SEEN_ON, end: SEEN_ON });
  });

  it("counts a confirmed pair once per pub", () => {
    const confirmation = {
      confirmationId: "confirmation-1", confirmedAt: CONFIRMED_ON,
      basis: "second_reporter" as const, confirmingDropId: "drop-b",
    };
    const built = build([
      confirmedDrop({ id: "drop-a", confirmation }),
      confirmedDrop({ id: "drop-b", confirmation }),
    ]);
    expect(built.published).toBe(1);
    const confirmationIds = built.snapshot.sources.map((source) =>
      source.kind === "confirmed_pint_drop" ? source.confirmationId : null,
    );
    expect(new Set(confirmationIds)).toEqual(new Set(["confirmation-1"]));
    expect(built.snapshot.sources.map((source) => source.id)).toEqual([
      "drop-drop-a",
    ]);
    expect(validatePintIndexSnapshot(built.snapshot)).toMatchObject({ ok: true });
  });
});

describe("what the Index refuses, and counts", () => {
  it("uses the most recent price at one pub", () => {
    const pair = (confirmationId: string, confirmedAt: string, peer: string) => ({
      confirmationId, confirmedAt, basis: "second_reporter" as const, confirmingDropId: peer,
    });
    const older = pair("confirmation-older", CONFIRMED_ON, "old-b");
    const newer = pair("confirmation-newer", "2026-09-20T20:00:00.000Z", "new-b");
    const built = build([
      confirmedDrop({ id: "old-a", priceGbp: 4.5, confirmation: older }),
      confirmedDrop({ id: "old-b", priceGbp: 4.5, confirmation: older }),
      confirmedDrop({ id: "new-a", priceGbp: 5.2, createdAt: "2026-09-18T20:00:00.000Z", confirmation: newer }),
      confirmedDrop({ id: "new-b", priceGbp: 5.2, createdAt: "2026-09-20T20:00:00.000Z", confirmation: newer }),
    ]);
    expect(built.snapshot.observations.map((observation) => observation.pricePence)).toEqual([520]);
    expect(built.snapshot.sources[0]?.id).toBe("drop-new-b");
    expect(validatePintIndexSnapshot(built.snapshot)).toMatchObject({ ok: true });
  });

  it("counts a public price without claiming a missing confirmation partner", () => {
    const built = build([confirmedDrop({
      id: "drop-a",
      confirmation: {
        confirmationId: "confirmation-pair", confirmedAt: CONFIRMED_ON,
        basis: "second_reporter", confirmingDropId: "drop-b",
      },
    })]);
    expect(built.snapshot.sources).toMatchObject([{ kind: "pint_drop" }]);
    expect(validatePintIndexSnapshot(built.snapshot)).toMatchObject({ ok: true });
  });

  it("chooses the cheapest pint on the latest menu across sources and ignores estimates and bottles", () => {
    const row = {
      venueId: "venue-crown", name: "The Crown", category: "beer", lane: "listing-site", standing: "listed",
      observedAt: "2026-09-10", publisher: "Pint Prices", sourceUrl: "https://www.pint-prices.com/pub/crown",
      basis: null, sampleSize: null, drinkLabel: "Lager", servingSize: "Pint", priceGbp: 6,
    } as const;
    const built = build([confirmedDrop({ id: "a", priceGbp: 4 })], () => "Camden", [
      row, { ...row, priceGbp: 5 }, { ...row, priceGbp: 3, servingSize: "Bottle" },
      { ...row, priceGbp: 2, drinkLabel: "Add a pint with a meal" },
      { ...row, priceGbp: 2, lane: "estimate", standing: "estimate" },
    ]);
    expect(built.snapshot.observations).toMatchObject([{ pricePence: 500, observedAt: "2026-09-10T00:00:00.000Z" }]);
    expect(built.snapshot.sources).toMatchObject([{ publisher: row.publisher, sourceUrl: row.sourceUrl }]);
    expect(validatePintIndexSnapshot(built.snapshot)).toMatchObject({ ok: true });
  });

  it("uses the map pint over a newer listing, but not over a newer Pint Drop", () => {
    const guinness = {
      venueId: "venue-crown", name: "The Crown", category: "beer", lane: "listing-site", standing: "listed",
      observedAt: "2026-09-20", publisher: "Guinndex", sourceUrl: "https://guinndex.co.uk/pub/crown",
      basis: null, sampleSize: null, drinkLabel: "Guinness", servingSize: "Pint", priceGbp: 3.99,
    } as const;
    const mapPint = {
      venueId: "venue-crown", pricePence: 199, observedAt: "2026-09-10T00:00:00.000Z",
      publisher: "Spooners", sourceUrl: "https://chneau.github.io/spooners/?venue=1",
    };
    const price = (drops: readonly IndexDropRow[]) => {
      const { snapshot } = build(drops, () => "Camden", [guinness], VENUES, GENERATED_AT, [mapPint]);
      expect(validatePintIndexSnapshot(snapshot)).toMatchObject({ ok: true });
      return snapshot.observations.map(row => row.pricePence);
    };
    expect(price([])).toEqual([199]);
    expect(price([confirmedDrop({ id: "newer", priceGbp: 4.5, createdAt: "2026-09-15T20:00:00.000Z" })])).toEqual([450]);
  });

  it("drops a pub it cannot name and a point outside every borough, separately", () => {
    const built = build(
      [
        confirmedDrop({ id: "drop-unknown", venueId: "venue-nowhere" }),
        confirmedDrop({ id: "drop-outside", venueId: "venue-anchor" }),
        confirmedDrop({ id: "drop-unpriced", priceGbp: null }),
      ],
      (_lat, lng) => (lng === -0.09 ? null : "Camden"),
    );
    const reasons = Object.fromEntries(
      built.snapshot.excluded.map((row) => [row.reason, row.observationCount]),
    );
    expect(reasons).toMatchObject({
      venue_not_in_index: 1,
      venue_outside_london_boroughs: 1,
      price_not_recorded: 1,
    });
    expect(built.examined).toBe(3);
    expect(built.published).toBe(0);
  });

  it("counts unconfirmed prices and holds out undated prices", () => {
    const built = build([
      confirmedDrop({ id: "public", confirmation: null }),
      confirmedDrop({ id: "unknown", createdAt: "" }),
    ]);
    expect(built.snapshot.sources).toMatchObject([{ kind: "pint_drop" }]);
    expect(built.snapshot.excluded).toMatchObject([{ reason: "date_missing", observationCount: 1 }]);
    expect(validatePintIndexSnapshot(built.snapshot)).toMatchObject({ ok: true });
  });
});

it("counts one pub once across a large history", () => {
  const drops = Array.from({ length: 20_000 }, (_, index) => confirmedDrop({
    id: `drop-${index}`,
    confirmation: {
      confirmationId: `confirmation-${Math.floor(index / 2)}`,
      confirmedAt: CONFIRMED_ON,
      basis: "second_reporter",
    },
  }));
  const built = build(drops);
  expect(built.published).toBe(1);
  expect(built.snapshot.sources.map((source) => source.id)).toEqual(["drop-drop-0"]);
});

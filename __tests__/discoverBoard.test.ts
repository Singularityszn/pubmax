import { describe, expect, it } from "vitest";

import {
  DISCOVER_BOARD_LIMIT,
  DISCOVER_BOARD_PATH,
  discoverBoardFromVenues,
  parseDiscoverBoard,
} from "@/lib/discoverBoard";
import { PINT_DATASET_OBSERVED_AT } from "@/lib/dataFreshness";
import { loadLondonPintRanking } from "@/lib/londonPintRanking.server";
import { TONIGHT_CHEAP_PINTS_LIMIT } from "@/lib/tonightCheapPints";
import { groupVenuePrices, type VenuePrice } from "@/lib/venues";
import { omitClosedCuratedVenues } from "@/lib/verifiedClosedPubs";
import { PINT_DATASET as dataset } from "./helpers/bundledData";
import shipped from "../public/data/discover/board.json";

// The fence over the Discover board: the shipped artifact must be exactly what
// `npm run build:discover-board` cuts from the bundled dataset today. Discover
// prints these rows to a stranger, so a board that has drifted from the dataset
// is a wrong price on a public page, and a stale board can no longer hide
// behind "the browser recomputes it anyway" now that the browser does not.

const venues = omitClosedCuratedVenues(groupVenuePrices(dataset as VenuePrice[]));

const evidence = {
  mapHref: "/map?sel=a",
  observedAt: "2026-01-01T12:00:00.000Z",
  publisher: { label: "Pub menu", url: "https://pub.example/menu" },
};

describe("the shipped Discover board", () => {
  it("publishes the same cheapest London pint as the hunt used by Tonight", async () => {
    const [winner] = await loadLondonPintRanking(1, shipped.rankedOn);
    expect(winner).toBeDefined();
    expect(shipped.cheapest[0]?.venue).toMatchObject({
      id: winner?.venueId,
      cheapestPrice: winner?.priceGbp,
    });
  });

  it("keeps Tonight's order, ranks one Wetherspoon and retains the historic baseline", async () => {
    const tonight = await loadLondonPintRanking(TONIGHT_CHEAP_PINTS_LIMIT, shipped.rankedOn);
    expect(shipped.cheapest.slice(0, TONIGHT_CHEAP_PINTS_LIMIT).map((row) => ({
      id: row.venue.id, area: row.area, price: row.venue.cheapestPrice,
    }))).toEqual(tonight.map((row) => ({
      id: row.venueId, area: row.borough, price: row.priceGbp,
    })));
    expect(tonight.filter((row) => row.chain === "wetherspoon")).toEqual([
      expect.objectContaining({ venueId: "venue-c7h9v4", priceGbp: 1.99, name: "Goldengrove" }),
    ]);
    expect(shipped.cheapest.filter((row) => row.publisher?.label === "Spooners")).toHaveLength(1);
    expect(shipped.cheapest.some((row) => row.venue.id === "venue-uk-w569138325")).toBe(false);
    expect(shipped.cheapest.some((row) => row.venue.id === "venue-o98nz5")).toBe(false);
    expect(shipped.baselines).toContainEqual(expect.objectContaining({
      id: "venue-o98nz5", cheapestPrice: 2.43,
    }));
  });

  it("is byte-for-byte what the bundled inputs yield today", async () => {
    const rebuilt = discoverBoardFromVenues(
      venues,
      PINT_DATASET_OBSERVED_AT.toISOString(),
      await loadLondonPintRanking(DISCOVER_BOARD_LIMIT, shipped.rankedOn),
    );
    expect(shipped).toEqual({ ...rebuilt, rankedOn: shipped.rankedOn });
  });

  it("dates the collection day, never the day it was written", () => {
    expect(shipped.observedAt).toBe(PINT_DATASET_OBSERVED_AT.toISOString());
  });

  it("ranks the published number of rows and holds every priced baseline", () => {
    expect(shipped.cheapest).toHaveLength(DISCOVER_BOARD_LIMIT);
    expect(shipped.baselines.length).toBe(
      venues.filter((venue) => typeof venue.cheapestPrice === "number").length,
    );
  });

  it("is a fraction of the dataset it replaces", () => {
    // The browser used to fetch ~6.87 MB to print ten rows. Guard the size the
    // page now pays for, so a future field on a baseline row cannot quietly
    // walk it back up.
    const bytes = Buffer.byteLength(JSON.stringify(shipped), "utf8");
    expect(bytes).toBeLessThan(200_000);
  });

  it("is served from the path the page reads", () => {
    expect(DISCOVER_BOARD_PATH).toBe("/data/discover/board.json");
  });
});

describe("parseDiscoverBoard", () => {
  it("reads the shipped board back", () => {
    const parsed = parseDiscoverBoard(shipped);
    expect(parsed?.cheapest).toHaveLength(DISCOVER_BOARD_LIMIT);
    expect(parsed?.baselines.length).toBe(shipped.baselines.length);
  });

  it("answers null for a body that is not a board", () => {
    expect(parseDiscoverBoard(null)).toBeNull();
    expect(parseDiscoverBoard("nope")).toBeNull();
    expect(parseDiscoverBoard({})).toBeNull();
    expect(parseDiscoverBoard({ cheapest: [], baselines: {} })).toBeNull();
  });

  it("drops a row it cannot read and keeps the rest", () => {
    const parsed = parseDiscoverBoard({
      observedAt: "2026-01-01T00:00:00.000Z",
      cheapest: [
        {
          ...evidence,
          rank: 1,
          area: "Southwark",
          standing: "listed",
          venue: { id: "a", name: "A", cheapestPint: "Lager", cheapestPrice: 4 },
        },
        { rank: 2, area: "Camden", standing: "listed", venue: { id: "b", name: "B", cheapestPrice: null } },
      ],
      baselines: [
        { id: "a", name: "A", cheapestPrice: 4 },
        { id: "", name: "B", cheapestPrice: 5 },
      ],
    });
    expect(parsed?.cheapest.map((row) => row.venue.id)).toEqual(["a"]);
    expect(parsed?.baselines.map((row) => row.id)).toEqual(["a"]);
  });

  // A figure without its trust word is the unlabelled board the captain
  // refused, so an unstamped row is dropped rather than given a default.
  it("drops a row carrying no standing, and one carrying a word that is not one", () => {
    const parsed = parseDiscoverBoard({
      observedAt: "2026-01-01T00:00:00.000Z",
      cheapest: [
        { rank: 1, area: "Southwark", venue: { id: "a", name: "A", cheapestPrice: 4 } },
        { rank: 2, area: "Camden", standing: "cheap", venue: { id: "b", name: "B", cheapestPrice: 5 } },
        { ...evidence, mapHref: "/map?sel=c", rank: 3, area: "Hackney", standing: "listed", venue: { id: "c", name: "C", cheapestPrice: 6 } },
      ],
      baselines: [],
    });
    expect(parsed?.cheapest.map((row) => row.venue.id)).toEqual(["c"]);
  });
});

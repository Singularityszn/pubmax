import { describe, expect, it } from "vitest";

import { buildCheapestHunt, huntCityPints, type HuntPint } from "@/lib/cheapestHunt";
import {
  tonightCheapPintCandidates,
  tonightCheapPints as rank,
  tonightCheapPintRows,
  type TonightCheapPintCandidate,
} from "@/lib/tonightCheapPints";

/**
 * What a quiet night answers with.
 *
 * No row here says a pub is quiet: the captain's F02 ruling settles that a
 * per-venue quiet reading does not exist in this product. A row says what it
 * can prove, which is a listed price at a named pub.
 */

const TODAY = "2026-12-06";

function tonightCheapPints(venues: readonly TonightCheapPintCandidate[], limit?: number) {
  return rank(venues, limit, TODAY);
}

const VENUES = [
  { id: "venue-a", name: "The Low Bell", primaryBorough: "Southwark", cheapestPrice: 4.2 },
  { id: "venue-b", name: "The High Horse", primaryBorough: "Camden", cheapestPrice: 7.4 },
  { id: "venue-c", name: "The Same Price", primaryBorough: "Hackney", cheapestPrice: 4.2 },
  { id: "venue-d", name: "The Unpriced", primaryBorough: "Brent", cheapestPrice: null },
  { id: "venue-e", name: "The Free One", primaryBorough: "Ealing", cheapestPrice: 0 },
].map((venue) => ({ ...venue, observedAt: TODAY }));

describe("tonight cheap pints", () => {
  it("keeps only real observation days in the inclusive 12-month window", () => {
    const observations = [undefined, "2025-12-05", "2026-02-30", "2026-12-07", "2025-12-06"];
    const candidates = observations.map((observedAt, index) => ({
      ...VENUES[0]!,
      id: String(index),
      cheapestPrice: index + 2,
      observedAt,
    }));
    expect(tonightCheapPintRows(candidates, TODAY).map((row) => row.observedAt)).toEqual(["2025-12-06"]);
  });

  it("orders cheapest first, then by name", () => {
    expect(tonightCheapPints(VENUES).map((row) => row.name)).toEqual([
      "The Low Bell",
      "The Same Price",
      "The High Horse",
    ]);
  });

  it("drops a pub with no listed figure", () => {
    const names = tonightCheapPints(VENUES).map((row) => row.name);
    expect(names).not.toContain("The Unpriced");
    expect(names).not.toContain("The Free One");
  });
});

/**
 * One chain, one row (site audit D17, 13 Sep 2026). The Spoons import set
 * £1.99 on a dozen Wetherspoon pubs, so the list read four Wetherspoons and
 * no other pub. A chain prices one menu across every branch: its cheapest
 * branch answers for the chain, and the other rows go to other pubs.
 */
describe("tonight cheap pints, one row per chain", () => {
  const SPOONS_NIGHT = [
    { id: "jdw-1", name: "The Fox on the Hill", primaryBorough: "Southwark", cheapestPrice: 1.99, chain: "wetherspoon" as const },
    { id: "jdw-2", name: "The George", primaryBorough: "Croydon", cheapestPrice: 1.99, chain: "wetherspoon" as const },
    { id: "jdw-3", name: "The Kentish Drovers", primaryBorough: "Southwark", cheapestPrice: 1.99, chain: "wetherspoon" as const },
    { id: "gk-1", name: "The Greene One", primaryBorough: "Camden", cheapestPrice: 3.1, chain: "greene-king" as const },
    { id: "gk-2", name: "The Greene Two", primaryBorough: "Camden", cheapestPrice: 3.2, chain: "greene-king" as const },
    { id: "ind-1", name: "The Free House", primaryBorough: "Hackney", cheapestPrice: 3.5, chain: null },
    { id: "ind-2", name: "The Local", primaryBorough: "Lambeth", cheapestPrice: 3.6 },
  ].map((venue) => ({ ...venue, observedAt: TODAY }));

  it("keeps the cheapest branch of each chain and gives the other rows to other pubs", () => {
    expect(tonightCheapPints(SPOONS_NIGHT).map((row) => row.venueId)).toEqual([
      "jdw-1",
      "gk-1",
      "ind-1",
      "ind-2",
    ]);
  });
});

/**
 * ONE RULE FOR "CHEAPEST IN LONDON" (design plan step 0.2b, 2 Nov 2026).
 * Tonight said "Cheapest in London, J.J. Moon's, £2.09" while the front door
 * said £2.43: Tonight ranked each pub's raw figure, and the £2.09 row was never
 * on the pub's own page, so the hunt (lib/cheapestHunt.ts) holds it out. The
 * list now takes the hunt's London pints in the hunt's own order.
 */
describe("tonight cheap pints, the hunt's London list", () => {
  function huntPint(overrides: Partial<HuntPint> & Pick<HuntPint, "venueId" | "pubName" | "priceGbp">): HuntPint {
    return {
      cityId: "london",
      placeName: "London",
      publisher: { label: "Pint Prices", url: "https://www.pint-prices.com/" },
      observedOn: "2026-10-02",
      standing: "listed",
      lane: "london-list",
      mapHref: `/map?sel=${overrides.venueId}` as HuntPint["mapHref"],
      ...overrides,
    };
  }

  const PINTS: HuntPint[] = [
    huntPint({ venueId: "venue-qall4d", pubName: "The Moon on the Hill", priceGbp: 2.43, observedOn: "2026-09-02" }),
    huntPint({ venueId: "venue-cbqtvi", pubName: "J.J. Moon's", priceGbp: 2.43 }),
    huntPint({ venueId: "venue-g5uud9", pubName: "J.J. Moon's", priceGbp: 2.43 }),
    huntPint({ venueId: "venue-19vregq", pubName: "Nags Head, Peckham", priceGbp: 2.9 }),
    huntPint({
      venueId: "venue-uk-w921298161",
      pubName: "The Artichoke",
      priceGbp: 4,
      lane: "uk-bundle",
      observedOn: "2026-09-21",
      mapHref: "/map?sel=venue-uk-w921298161&at=51.5,-0.1" as HuntPint["mapHref"],
    }),
  ];
  const LONDON_LIST = new Map([
    ["venue-cbqtvi", { id: "venue-cbqtvi", website: "", prices: [], primaryBorough: "Brent" }],
    ["venue-g5uud9", { id: "venue-g5uud9", website: "", prices: [], primaryBorough: "Hillingdon" }],
    ["venue-qall4d", { id: "venue-qall4d", website: "", prices: [], primaryBorough: "Sutton" }],
    ["venue-19vregq", { id: "venue-19vregq", website: "", prices: [], primaryBorough: "Southwark" }],
  ]);
  const SPOONS = new Set(["venue-cbqtvi", "venue-g5uud9", "venue-qall4d"]);

  const rows = tonightCheapPints(
    tonightCheapPintCandidates(huntCityPints(PINTS, "london"), LONDON_LIST, SPOONS),
  );

  it("keeps hunt pints with a named publisher whatever their day", () => {
    const candidates = tonightCheapPintCandidates([
      huntPint({ venueId: "valid", pubName: "Valid", priceGbp: 5 }),
      huntPint({ venueId: "bad-day", pubName: "Bad day", priceGbp: 3, observedOn: "2026-02-30" }),
      huntPint({ venueId: "no-publisher", pubName: "No publisher", priceGbp: 2, publisher: { label: "", url: "" } }),
    ], LONDON_LIST, SPOONS);
    expect(candidates.map((row) => row.id)).toEqual(["valid", "bad-day"]);
  });

  it("carries the hunt's selected serving and source through to the presentation row", () => {
    const selected = huntPint({ venueId: "valid", pubName: "Valid", priceGbp: 5 });
    const candidate = tonightCheapPintCandidates([{ ...selected, drinkLabel: "Selected lager", servingSize: "pint" }], LONDON_LIST, SPOONS);
    expect(tonightCheapPints(candidate)[0]).toMatchObject({
      drinkLabel: "Selected lager", servingSize: "pint",
      publisher: { label: "Pint Prices", url: "https://www.pint-prices.com/" },
      observedAt: "2026-10-02T12:00:00.000Z",
    });
  });

  it("opens on the pub the front door's London row names", () => {
    const londonRow = buildCheapestHunt(PINTS).cities.find((city) => city.cityId === "london")?.pint;
    expect(rows[0]?.venueId).toBe(londonRow?.venueId);
    expect(rows[0]?.priceGbp).toBe(londonRow?.priceGbp);
  });
});

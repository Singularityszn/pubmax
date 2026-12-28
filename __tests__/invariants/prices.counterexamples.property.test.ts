// BROKEN invariants. Every test in this file FAILS on purpose and prints its
// shrunk counterexample. The passing files stay green. Do not fix a test here
// by weakening it: fix the production code, then move the property to a
// passing file. Reachability evidence is in the comment above each test.

import { readFileSync } from "node:fs";

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { planNightPlace } from "@/components/plan/planNightPlace";
import { beerPintServing } from "@/lib/beerPintServing";
import { cheaperListedPint } from "@/lib/cheaperListedPint";
import { cheapestPintPoints } from "@/lib/cheapestPintScope";
import { bestCorroboratedRow, type CommunityPriceAgreementRow } from "@/lib/communityPrice";
import { formatGbp, formatMoney, formatPinPriceLabel } from "@/lib/formatGbp";
import { haversineKm } from "@/lib/haversine";
import { iePriceRow } from "@/lib/iePriceRow";
import { basePubPint } from "@/lib/loggedPints";
import { messagePlanDetail } from "@/lib/messagePlanDetail";
import { nationalPlanPubs } from "@/lib/nationalPlanPub";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { bundleRowsByVenue, parseUkPriceBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { basePubPintRow } from "@/lib/ukBasePubsNear";
import { venuePriceLane } from "@/lib/venuePriceLane";

import { hostileNumber, osmRef, printSeed, realBasePubs, realIeRows, run } from "./pricesInvariantKit";

printSeed("prices.counterexamples");

const TODAY = "2026-12-28";
const NOW = Date.parse(`${TODAY}T12:00:00Z`);
const MONEY = /^[£€]\d+\.\d{2}$/;

const irishPub = (ref: string, pence: number, lat: number, lng: number): UkBasePub => ({
  id: `venue-ie-${ref}`, name: `Pub ${ref}`, address: "", lat, lng, curatedVenueId: "", kind: "pub", currency: "EUR",
  listedPint: [pence, "2026-12-01"] as unknown as UkBasePub["listedPint"],
});

/** The same steps `findCheaperListedPint` runs outside a city pack (lib/cheaperListedPint.ts:39-44). */
function cheaperNearbyOnThePubPage(here: UkBasePub, around: readonly UkBasePub[]) {
  const pint = basePubPint(here)!;
  const rows = around.flatMap((pub) => (pub.curatedVenueId ? [] : basePubPintRow(pub) ?? []));
  return cheaperListedPint({ id: here.id, name: here.name, latitude: here.lat, longitude: here.lng, priceGbp: pint[0] / 100 }, rows, TODAY);
}

describe("BROKEN and reachable today: pounds and euros", () => {
  // Caller: app/pubs/[id]/page.tsx:315 renders PubPageActions for every base pub
  // with priceGbp = pint[0] / 100, which is euros for an Irish pub. The button
  // "Find cheaper nearby" calls findCheaperListedPint (PubPageActions.tsx:24).
  // lib/ukBasePubsNear.ts:16 drops every euro pub, so the answer is always null
  // and PubPageActions.tsx:108 prints "No listed pint at least 20p cheaper
  // within 1.5 km."
  // KEEP: see the list in pricesInvariantKit.ts.
  it("BROKEN: an Irish pub with a cheaper Irish pint 100 m away gets that pub from Find cheaper nearby", async () => {
    await fc.assert(fc.property(osmRef, osmRef, fc.integer({ min: 300, max: 1200 }), fc.integer({ min: 20, max: 250 }), (a, b, pence, saving) => {
      fc.pre(a !== b);
      const here = irishPub(a, pence, 53.3498, -6.2603);
      const there = irishPub(b, pence - saving, 53.3507, -6.2603);
      expect(cheaperNearbyOnThePubPage(here, [here, there])?.venueId).toBe(there.id);
    }), run);
  });

  it("BROKEN: no real Irish pub is told that nothing nearby is cheaper when a real Irish pub nearby is cheaper", async () => {
    const pubs = realBasePubs().filter((pub) => !pub.unnamed && pub.kind === "pub");
    const irish = pubs.filter((pub) => pub.currency === "EUR" && basePubPint(pub));
    const wrong: string[] = [];
    for (const here of irish) {
      const [pence] = basePubPint(here)!;
      const around = irish.filter((pub) => pub.id !== here.id && Math.abs(pub.lat - here.lat) < 0.02
        && haversineKm([here.lng, here.lat], [pub.lng, pub.lat]) <= 1.5);
      const cheaper = around.find((pub) => pence - basePubPint(pub)![0] >= 20 && basePubPint(pub)![1] >= "2025-12-28");
      if (cheaper && cheaperNearbyOnThePubPage(here, around) === null) {
        wrong.push(`${here.name} (${here.id}) €${(pence / 100).toFixed(2)}: ${cheaper.name} (${cheaper.id}) €${(basePubPint(cheaper)![0] / 100).toFixed(2)}`);
      }
    }
    console.log(`[counterexample] ${wrong.length} of ${irish.length} priced Irish pubs get a false "none cheaper". First: ${wrong[0]}`);
    expect(wrong).toEqual([]);
  });

  // Caller: components/plan/PlanComposer.tsx:4077 passes the first stop's pub
  // and its price to planNightPlace. lib/nationalPlanPub.ts:8 offers Irish base
  // pubs with listedPint.pence in euro cents, and components/plan/planStopPrice.ts
  // returns that figure in `pence`. planNightPlace.ts:18 prints it with
  // formatPence and a pound band.
  // KEEP: see the list in pricesInvariantKit.ts.
  it("BROKEN: the Plan map never prints an Irish start pub's price in pounds or in a pound band", async () => {
    await fc.assert(fc.property(osmRef, fc.integer({ min: 1, max: 3000 }), (ref, pence) => {
      const pub = irishPub(ref, pence, 53.3498, -6.2603);
      const option = nationalPlanPubs([pub], []).get(pub.id)!;
      const place = planNightPlace(option, { displayPrice: { pence: option.listedPint!.pence, pint: true } } as never, undefined);
      expect(place?.price?.label).toBe(`€${(pence / 100).toFixed(2)}`);
      expect(place?.price?.className).toBe("");
    }), run);
  });

  // Caller: components/messages/usePlanCardDetail.ts:31 feeds /api/plans/<id>
  // to messagePlanDetail. lib/planStopListedPint.server.ts:66-70 attaches a
  // listedPint to every national stop, Irish ones included. messagePlanDetail.ts:82-83
  // prints each stop and the sum with formatPence and never reads the venue id.
  // KEEP: see the list in pricesInvariantKit.ts.
  it("BROKEN: a plan card in a chat prints an Irish stop in euros and never adds pounds to euros", async () => {
    const stop = (venueId: string, position: number, pence: number) => ({
      venueId, venueName: `Stop ${position}`, position, listedPint: { pence, observedAt: "2026-12-01", sourceLabel: null, sourceUrl: null },
    });
    await fc.assert(fc.property(osmRef, osmRef, fc.integer({ min: 1, max: 3000 }), fc.integer({ min: 1, max: 3000 }), (uk, ie, pounds, euros) => {
      const detail = messagePlanDetail({
        plan: { title: "Night", startTime: "2099-01-01T19:00:00.000Z", status: "planned" }, crew: [],
        stops: [stop(`venue-uk-${uk}`, 0, pounds), stop(`venue-ie-${ie}`, 1, euros)],
      }, []);
      expect(detail?.stops[1]?.price).toBe(`€${(euros / 100).toFixed(2)}`);
      expect(detail?.perHead).toBeNull();
    }), run);
  });
});

describe("BROKEN against the captain's rule: an unknown serving counts as a pint", () => {
  // lib/iePriceRow.ts:13 turns an Irish beer row with no stated serving into
  // "Size not stated", which no pint reader accepts. The code comment says this
  // is deliberate. The captain's rule (11 Dec 2026) says the opposite, so the
  // captain must choose. scripts/build_uk_base_shards.mjs:592-600 builds each
  // Irish pub's listed pint from these rows.
  const beerRow = (serving: string | undefined, priceEur: number) => ({
    venueId: "venue-ie-n1", name: "Pub", category: "beer", priceEur, currency: "EUR", observedAt: "2026-12-01",
    sourceUrl: "https://pub.example/menu", host: "pub.example", drinkLabel: "Guinness", ...(serving === undefined ? {} : { servingSize: serving }),
  });

  it("BROKEN: an Irish beer with no stated serving gives the pub a pint price", async () => {
    await fc.assert(fc.property(fc.constantFrom(undefined, "", " ", "unknown", "Unknown"), fc.integer({ min: 300, max: 1200 }), (serving, cents) => {
      const row = iePriceRow(beerRow(serving, cents / 100)) as UkPriceBundleRow;
      expect(runtimeBundlePricesForCategory([row], "beer", NOW).listed?.priceGbp).toBe(cents / 100);
    }), run);
  });

  it("BROKEN: every real Irish pub with a beer of unknown serving shows a price", async () => {
    const rows = realIeRows().map(iePriceRow).filter((row): row is UkPriceBundleRow => row !== null);
    const unpriced: string[] = [];
    for (const [venueId, held] of bundleRowsByVenue(rows)) {
      const unknown = held.filter((row) => row.category === "beer" && row.servingSize === "Size not stated");
      if (unknown.length > 0 && !runtimeBundlePricesForCategory(held, "beer", NOW).listed) {
        unpriced.push(`${unknown[0]!.name} (${venueId}): ${unknown.length} beers, for example ${unknown[0]!.drinkLabel} €${unknown[0]!.priceGbp.toFixed(2)}`);
      }
    }
    console.log(`[counterexample] ${unpriced.length} real Irish pubs hold only unknown-serving beers and show no price: ${unpriced.join("; ")}`);
    expect(unpriced).toEqual([]);
  });
});

describe("BROKEN at the leaf, no real row triggers it today", () => {
  // lib/drinkMeasureText.mjs:56 reads a measure word as part of a name unless it
  // ends the text or "of", "a" or "pint" follows it. That keeps "Half Moon IPA"
  // a pint, and it also keeps "Half Guinness" a pint. Caller:
  // lib/runtimeBundlePrices.ts:11 for a harvested beer row with no serving
  // field. Real rows: 0 of 42,454 pint rows. The 12 real labels that start with
  // one of these words are beer names with a stated pint.
  it("BROKEN: a measure word before a known beer, with no stated serving, is not a pint", async () => {
    await fc.assert(fc.property(fc.constantFrom("Half", "Schooner", "Small", "Third"), fc.constantFrom("Guinness", "Peroni", "Carling", "Neck Oil"), fc.constantFrom(undefined, "", "unknown"), (measure, name, serving) => {
      expect(beerPintServing("beer", serving, `${measure} ${name}`)).toBe(false);
    }), run);
  });
});

describe("BROKEN and reachable today, with no change of price", () => {
  // lib/priceObservationDate.ts:63 keeps the first drink it meets when two drinks
  // tie on day and price. Caller: lib/ukPriceBundle.ts:707 (bundlePriceInputs),
  // which names the pub's listed pint on the venue sheet. The price is the same
  // in both orders. Only the drink named beside it follows the row order of the bundle.
  it("BROKEN: the drink named as a pub's listed pint does not depend on the order of the pub's rows", () => {
    const rows = parseUkPriceBundleRows(JSON.parse(readFileSync("public/data/uk_prices/rows.json", "utf8")));
    const flipped: string[] = [];
    let priced = 0;
    for (const [venueId, held] of bundleRowsByVenue(rows)) {
      const forward = runtimeBundlePricesForCategory(held, "beer", NOW).listed;
      if (!forward) continue;
      priced += 1;
      const backward = runtimeBundlePricesForCategory([...held].reverse(), "beer", NOW).listed!;
      expect(backward.priceGbp, venueId).toBe(forward.priceGbp);
      if (backward.drinkLabel !== forward.drinkLabel) flipped.push(`${venueId}: ${forward.drinkLabel} or ${backward.drinkLabel} at £${forward.priceGbp.toFixed(2)}`);
    }
    console.log(`[counterexample] ${flipped.length} of ${priced} real pubs name a different drink when their rows are read in reverse. First: ${flipped[0]}`);
    expect(flipped).toEqual([]);
  });
});

describe("BROKEN at the leaf, no reachable caller found", () => {
  // Guard: every published price is a positive whole number of pence (held over
  // all real rows in prices.money), validateCommunityPrice keeps 1 to 30, and
  // readTypedPrice keeps 0.01 to 500. No caller was found that passes NaN,
  // a negative value or 1e21.
  it("BROKEN: money always prints a symbol, digits and two decimals", async () => {
    await fc.assert(fc.property(hostileNumber, (value) => {
      expect(formatMoney(value, "GBP")).toMatch(MONEY);
    }), run);
  });

  // Guard: the same. A half penny needs a price that is not whole pence, and an
  // estimate prints through priceStandingFigure only. lib/chainPubWeight.mjs:31
  // can return a half penny for a zone median, so this guard is the data, not the code.
  it("BROKEN: the pin label and the sheet figure print the same pence for one price", async () => {
    await fc.assert(fc.property(fc.integer({ min: 100, max: 1200 }).map((pence) => Number(`${(pence / 100).toFixed(2)}5`)), (price) => {
      expect(formatPinPriceLabel(price)).toBe(formatGbp(price));
    }), run);
  });

  // Guard: a pack row comes from the hunt, which reads validated rows only.
  it("BROKEN: the cheapest pint list stays in price order for any row", async () => {
    const row = fc.record({ id: fc.uuid(), priceGbp: fc.oneof(fc.integer({ min: 100, max: 900 }).map((p) => p / 100), fc.constant(Number.NaN)) });
    await fc.assert(fc.property(fc.uniqueArray(row, { selector: (r) => r.id, minLength: 2, maxLength: 6 }), (rows) => {
      const pack = { cityId: "london" as const, cityName: "London", noPrices: false, rows: [] };
      const live = { rows: rows.map((r) => ({ ...r, name: r.id, area: "", on: TODAY, at: [51.5, -0.1] as [number, number] })), unplaced: [] };
      const prices = cheapestPintPoints(pack, TODAY, live).map((point) => point.cheapestPrice as number).filter((price) => !Number.isNaN(price));
      expect(prices).toEqual([...prices].sort((a, b) => a - b));
    }), run);
  });

  // Guard: the server stamps submittedAt in milliseconds, so two reports for one
  // pub and drink must land in the same millisecond. Then the store's row order
  // decides which price the map paints.
  it("BROKEN: the map candidate does not depend on the order of two reports with one timestamp", async () => {
    const report = fc.record({
      drinkCategory: fc.constant("beer" as const), priceGbp: fc.integer({ min: 100, max: 3000 }).map((p) => p / 100),
      submittedAt: fc.constantFrom(NOW - 1000, NOW - 2000), actor: fc.constantFrom("a", "b", "c", null),
    }) as fc.Arbitrary<CommunityPriceAgreementRow>;
    await fc.assert(fc.property(fc.array(report, { minLength: 2, maxLength: 5 }), (rows) => {
      expect(bestCorroboratedRow([...rows].reverse(), NOW)?.row.priceGbp).toBe(bestCorroboratedRow(rows, NOW)?.row.priceGbp);
    }), run);
  });

  // Guard: lib/pintDropPrice.ts:32 keeps a Pint Drop price above zero and finite
  // before it can become latestContributorPrice.
  it("BROKEN: a Pint Drop price that is not a positive amount never takes the place of the pub's price", async () => {
    await fc.assert(fc.property(fc.constantFrom(0, -1, Number.NaN), fc.integer({ min: 200, max: 1200 }), (drop, seed) => {
      const lane = venuePriceLane({ cheapestPrice: seed / 100, kind: "pub" }, drop, null);
      expect(lane?.lane).not.toBe("contributor");
    }), run);
  });
});

// Which price leads: a Pint Drop, a listed price, a seed price or an estimate.
// Each property carries its label: PROVED (checked against the code) or HELD
// (no counterexample in 2000 runs plus every real row).

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { basePubPrice } from "@/lib/basePubPrice";
import { isRecordedPintPrice } from "@/lib/beerPintServing";
import { basePubPint } from "@/lib/loggedPints";
import { pinPriceStack } from "@/lib/mapPinPrice";
import { PINT_PRICE_BAND_GBP } from "@/lib/priceRowEligibility.mjs";
import { priceStandingFor, standingCarriesAuthority } from "@/lib/priceTier";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { authoritativeBundleRows, strongestBundleRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukBasePubsToGeoJSON } from "@/lib/ukBasePubs";
import { venuePriceLane, venuePriceLaneObservedGbp, venuePriceLanePintGbp } from "@/lib/venuePriceLane";
import type { Venue } from "@/lib/venues";

import { pence, printSeed, realBasePubs, realLondonVenues, run } from "./pricesInvariantKit";

printSeed("prices.estimate");

const NOW = Date.parse("2026-12-28T12:00:00Z");
const price = pence.map((p) => p / 100);
const maybe = <T>(arbitrary: fc.Arbitrary<T>) => fc.option(arbitrary, { nil: null });
const listed = fc.record({ priceGbp: price, sourceUrl: fc.constant("https://pub.example/menu"), observedAt: fc.constant("2026-12-01") });
const estimate = fc.record({ priceGbp: price, basis: fc.constant("locality:Camden"), sampleSize: fc.integer({ min: 3, max: 60 }), computedAt: fc.constant("2026-12-01") });

describe("a pub on the London list: which price stands", () => {
  const inputs = fc.record({ seed: maybe(price), drop: fc.constantFrom(null, undefined).chain((none) => fc.oneof(fc.constant(none), price)), listed: maybe(listed), estimate: maybe(estimate) });

  it("PROVED from the code: one Pint Drop beats the seed price, a listed price and an estimate, and its figure is the drop", async () => {
    await fc.assert(fc.property(inputs, price, (input, drop) => {
      const lane = venuePriceLane({ cheapestPrice: input.seed, kind: "pub" }, drop, null, { listed: input.listed, estimate: input.estimate });
      expect(lane).toEqual({ lane: "contributor", contributorPrice: drop });
      expect(venuePriceLaneObservedGbp(lane!)).toBe(drop);
    }), run);
  });

  it("HELD: the order is Pint Drop, listed, seed, estimate. The figure is one of the inputs. An estimate is never an observed figure", async () => {
    await fc.assert(fc.property(inputs, (input) => {
      const lane = venuePriceLane({ cheapestPrice: input.seed, kind: "pub" }, input.drop, null, { listed: input.listed, estimate: input.estimate });
      const expected = typeof input.drop === "number" ? "contributor" : input.listed ? "listed" : input.seed !== null ? "baseline" : input.estimate ? "estimate" : null;
      expect(lane?.lane ?? null).toBe(expected);
      if (!lane) return;
      const observed = venuePriceLaneObservedGbp(lane);
      expect(observed).toBe(expected === "contributor" ? input.drop : expected === "listed" ? input.listed!.priceGbp : expected === "baseline" ? input.seed : null);
      expect(venuePriceLanePintGbp(lane)).toBe(observed);
      if (lane.lane === "estimate") {
        expect(lane.estimate).toBe(input.estimate);
        expect(standingCarriesAuthority(priceStandingFor({ estimate: lane.estimate }).standing)).toBe(false);
      }
    }), run);
  });

  it("HELD: the pin of every real London venue prints the venue's own seed price or nothing, with no signal", () => {
    const venues = realLondonVenues(NOW);
    let priced = 0;
    for (const venue of venues) {
      const { price: pin, sourcedPrice } = pinPriceStack(venue, undefined, null, null);
      if (pin === null) {
        expect(venue.cheapestPrice, venue.id).toBeNull();
        continue;
      }
      priced += 1;
      const lane = venuePriceLane(venue as Venue, undefined, null);
      expect(lane === null ? null : lane.lane, venue.id).not.toBe("estimate");
      expect(Number.isFinite(pin) && pin > 0, venue.id).toBe(true);
      expect(sourcedPrice === null || sourcedPrice === pin, venue.id).toBe(true);
    }
    expect(priced).toBeGreaterThan(700);
  });
});

describe("a pub of the UK layer: which price leads its sheet", () => {
  const input = fc.record({
    drop: maybe(fc.record({ latestContributorPrice: price, latestContributorAt: fc.integer({ min: 1, max: NOW }) })),
    listed: maybe(listed), estimate: maybe(estimate), listedOnRecord: fc.boolean(), readsAnswered: fc.boolean(),
    presence: fc.constantFrom("present", "absent", "unknown", undefined),
  });

  it("HELD: a confirmed Pint Drop leads, then a listed price. An estimate leads only when every read answered and found no price", async () => {
    await fc.assert(fc.property(input, (given) => {
      const { lead } = basePubPrice({ rows: [], ...given } as never);
      if (given.drop) {
        expect(lead).toEqual({ kind: "logged", priceGbp: given.drop.latestContributorPrice, report: null });
      } else if (given.listed) {
        expect(lead).toEqual({ kind: "listed", listed: given.listed });
      } else if (given.estimate && given.readsAnswered && !given.listedOnRecord && given.presence === "absent") {
        expect(lead).toEqual({ kind: "estimate", estimate: given.estimate });
      } else {
        expect(lead).toEqual({ kind: "none" });
      }
    }), run);
  });
});

describe("an estimate never passes as a recorded price", () => {
  const row = (over: Partial<UkPriceBundleRow>): UkPriceBundleRow => ({
    venueId: "venue-uk-n1", name: "Pub", category: "beer", priceGbp: 5, lane: "site-harvest", standing: "listed",
    sourceUrl: "https://pub.example/menu", publisher: "pub.example", observedAt: "2026-12-01", basis: null, sampleSize: null, ...over,
  });
  // An estimate outside the pint band of 2.00 to 12.00 is dropped (lib/priceRowEligibility.mjs:39), so the domain is the band.
  const estimateRow = fc.integer({ min: 200, max: 1200 }).map((p) => p / 100).map((priceGbp) => row({ lane: "estimate", standing: "estimate", sourceUrl: null, publisher: null, basis: "locality:Camden", sampleSize: 12, priceGbp }));
  const listedRow = fc.tuple(fc.integer({ min: 200, max: 1200 }), fc.constantFrom("Guinness", "Carling", "Peroni")).map(([p, drinkLabel]) => row({ priceGbp: p / 100, drinkLabel, servingSize: "Pint" }));

  it("HELD: an estimate row is never authoritative, never a recorded pint and never the listed price. A listed pint always outranks it", async () => {
    await fc.assert(fc.property(fc.array(estimateRow, { maxLength: 3 }), fc.array(listedRow, { maxLength: 3 }), (estimates, listedRows) => {
      const rows = [...estimates, ...listedRows];
      for (const candidate of estimates) expect(isRecordedPintPrice(candidate)).toBe(false);
      expect(authoritativeBundleRows(rows).every((kept) => kept.standing !== "estimate")).toBe(true);
      const prices = runtimeBundlePricesForCategory(rows, "beer", NOW);
      expect(prices.listed === null).toBe(listedRows.length === 0);
      if (prices.listed) expect(listedRows.map((kept) => kept.priceGbp)).toContain(prices.listed.priceGbp);
      if (prices.estimate) expect(estimates.map((kept) => kept.priceGbp)).toContain(prices.estimate.priceGbp);
      const decision = priceStandingFor(prices);
      expect(decision.standing).toBe(listedRows.length ? "listed" : estimates.length ? "estimate" : "none");
      expect(strongestBundleRow(rows.filter((kept) => kept.standing === "estimate")).standing).toBe(estimates.length ? "estimate" : "none");
    }), run);
  });

  it("HELD: every real estimate of the base layer is answerable, in pounds, whole pence and inside the pint band (29,206 estimates)", () => {
    let estimates = 0;
    for (const pub of realBasePubs()) {
      if (!pub.estimate) continue;
      estimates += 1;
      const decision = priceStandingFor({ estimate: pub.estimate });
      expect(decision.standing, pub.id).toBe("estimate");
      expect(pub.currency, pub.id).toBeUndefined();
      expect(pub.estimate.priceGbp >= PINT_PRICE_BAND_GBP.minGbp && pub.estimate.priceGbp <= PINT_PRICE_BAND_GBP.maxGbp, pub.id).toBe(true);
      expect(Math.abs(pub.estimate.priceGbp * 100 - Math.round(pub.estimate.priceGbp * 100)), pub.id).toBeLessThan(1e-6);
    }
    expect(estimates).toBeGreaterThan(25_000);
  });

  it("HELD: on the map no real pub carries both a listed price label and an estimate label, and an estimate label needs a finished read that found no price", () => {
    const pubs = realBasePubs();
    const absent = new Map(pubs.map((pub) => [pub.id, "absent" as const]));
    const withRead = ukBasePubsToGeoJSON(pubs, null, null, absent).features;
    const withoutRead = ukBasePubsToGeoJSON(pubs).features;
    let labelled = 0;
    pubs.forEach((pub, index) => {
      const read = withRead[index]!.properties as Record<string, unknown>;
      expect((withoutRead[index]!.properties as Record<string, unknown>).estimateLabel, pub.id).toBeUndefined();
      if (read.estimateLabel === undefined) return;
      labelled += 1;
      expect(read.listedPriceLabel, pub.id).toBeUndefined();
      expect(basePubPint(pub), pub.id).toBeUndefined();
      expect(read.estimateLabel, pub.id).toBe(`£${pub.estimate!.priceGbp.toFixed(2)}`);
    });
    expect(labelled).toBeGreaterThan(20_000);
  });
});

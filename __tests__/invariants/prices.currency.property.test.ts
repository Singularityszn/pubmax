// Pounds and euros never share a unit. Each property carries its label:
// PROVED (exhaustive over the stated domain, or checked against the code) or
// HELD (no counterexample in 2000 runs plus every real row). The surfaces that
// DO mix them are in prices.counterexamples.

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { planStopPrice } from "@/components/plan/planStopPrice";
import { currencyForVenueId, currencySymbol, formatMoneyPence } from "@/lib/formatGbp";
import { haversineKm } from "@/lib/haversine";
import { basePubPint } from "@/lib/loggedPints";
import { unloadedPubPrice } from "@/lib/nearestPubPrice";
import { planCurrency, routePriceLabel, routePriceTotals } from "@/lib/planRouteView";
import { ukBasePubsForDrawableVenues, ukBasePubsToGeoJSON, type UkBasePub } from "@/lib/ukBasePubs";
import { basePubPintRow } from "@/lib/ukBasePubsNear";

import { osmRef, printSeed, realBasePubs, realIeRows, realSlimRows, run, unicodeName } from "./pricesInvariantKit";

printSeed("prices.currency");

const basePub: fc.Arbitrary<UkBasePub> = fc.record({
  irish: fc.boolean(), ref: osmRef, name: unicodeName.filter((name) => name.trim().length > 0),
  lat: fc.double({ min: 50, max: 58, noNaN: true }), lng: fc.double({ min: -10, max: 1.5, noNaN: true }),
  kind: fc.constantFrom("pub", "bar", "club"), listed: fc.option(fc.integer({ min: 1, max: 3000 }), { nil: null }),
  logged: fc.option(fc.integer({ min: 100, max: 3000 }), { nil: null }), estimate: fc.option(fc.integer({ min: 200, max: 1200 }), { nil: null }),
}).map(({ irish, ref, name, lat, lng, kind, listed, logged, estimate }) => ({
  id: `venue-${irish ? "ie" : "uk"}-${ref}`, name, address: "", lat, lng, curatedVenueId: "", kind,
  ...(irish ? { currency: "EUR" as const } : {}),
  ...(listed === null ? {} : { listedPint: [listed, "2026-12-01"] }),
  ...(logged === null ? {} : { loggedPint: [logged, "2026-12-10"] as const }),
  ...(estimate === null || irish ? {} : { estimate: { priceGbp: estimate / 100, basis: "locality", sampleSize: 12, detail: "Camden", computedAt: "2026-12-01" } }),
}) as unknown as UkBasePub);

function expectOneCurrency(pub: UkBasePub, properties: Record<string, unknown>): void {
  const pint = pub.kind === "club" ? undefined : basePubPint(pub);
  if (!pint) {
    expect(properties.listedPriceLabel).toBeUndefined();
    expect(properties.listedPriceGbp).toBeUndefined();
    expect(properties.listedPriceEur).toBeUndefined();
    return;
  }
  const euro = pub.currency === "EUR";
  expect(properties.listedPriceLabel).toBe(formatMoneyPence(pint[0], euro ? "EUR" : "GBP"));
  expect(String(properties.listedPriceLabel).startsWith(euro ? "€" : "£")).toBe(true);
  expect(properties[euro ? "listedPriceEur" : "listedPriceGbp"]).toBe(pint[0] / 100);
  expect(properties[euro ? "listedPriceGbp" : "listedPriceEur"]).toBeUndefined();
  if (euro) expect(properties.listedPriceBucket).toBeUndefined();
}

describe("currency: the base map layer", () => {
  it("HELD: a euro pub's pin carries a euro label and no pound figure or pound band, and a pound pub's pin carries no euro figure", async () => {
    await fc.assert(fc.property(fc.array(basePub, { minLength: 1, maxLength: 6 }), (pubs) => {
      const features = ukBasePubsToGeoJSON(pubs).features;
      pubs.forEach((pub, index) => expectOneCurrency(pub, features[index]!.properties as Record<string, unknown>));
    }), run);
  });

  it("HELD: the same holds for every real pub of the base layer (49,985 pubs, 4,358 Irish)", () => {
    const pubs = realBasePubs();
    expect(pubs.length).toBeGreaterThan(45_000);
    const features = ukBasePubsToGeoJSON(pubs).features;
    let irishPriced = 0;
    pubs.forEach((pub, index) => {
      expectOneCurrency(pub, features[index]!.properties as Record<string, unknown>);
      if (pub.currency === "EUR" && basePubPint(pub)) irishPriced += 1;
    });
    expect(irishPriced).toBeGreaterThan(900);
  });

  it("HELD: a pound price limit never keeps a priced euro pub, and never drops an unpriced pub", async () => {
    await fc.assert(fc.property(fc.array(basePub, { maxLength: 8 }), fc.integer({ min: 100, max: 3000 }), (pubs, limit) => {
      const kept = ukBasePubsForDrawableVenues(pubs, new Set(), limit / 100);
      for (const pub of kept) {
        const pint = basePubPint(pub);
        if (pint) expect(pub.currency !== "EUR" && pint[0] <= limit).toBe(true);
      }
      for (const pub of pubs) if (pub.kind !== "club" && !basePubPint(pub)) expect(kept).toContain(pub);
    }), run);
  });

  it("PROVED from the code: the pound cheapest list takes no euro pub, and a pound pub's row is its own pence", async () => {
    await fc.assert(fc.property(basePub, (pub) => {
      const row = basePubPintRow(pub);
      const pint = basePubPint(pub);
      expect(row === null).toBe(!pint || pub.currency === "EUR");
      if (row) expect([row.id, row.priceGbp, row.on]).toEqual([pub.id, pint![0] / 100, pint![1]]);
    }), run);
  });

  it("HELD: the Near me figure for a euro pub is in euros with no band", async () => {
    await fc.assert(fc.property(basePub, fc.option(fc.integer({ min: 100, max: 3000 }).map((p) => p / 100), { nil: undefined }), (pub, listedGbp) => {
      const price = unloadedPubPrice(pub.id, pub.currency === "EUR" ? undefined : listedGbp, pub);
      if (!price) return;
      expect(price.label.startsWith(currencySymbol(pub.currency ?? "GBP"))).toBe(true);
      if (pub.currency === "EUR") expect(price.band).toBeNull();
    }), run);
  });
});

describe("currency: a plan", () => {
  const stop = fc.record({ irish: fc.boolean(), ref: osmRef, pence: fc.option(fc.oneof(fc.integer({ min: 1, max: 3000 }), fc.constantFrom(0, -5, 1.5, Number.NaN)), { nil: null }) })
    .map(({ irish, ref, pence }) => ({ venueId: `venue-${irish ? "ie" : "uk"}-${ref}`, pence }));

  // KEEP: see the list in pricesInvariantKit.ts.
  it("HELD: a route total is a sum in one currency, and a plan with both prints no sum", async () => {
    await fc.assert(fc.property(fc.array(stop, { maxLength: 8 }), (stops) => {
      const totals = routePriceTotals(stops.map((s) => s.pence), stops);
      const currencies = new Set(stops.map((s) => currencyForVenueId(s.venueId)));
      const valid = stops.filter((s) => typeof s.pence === "number" && Number.isSafeInteger(s.pence) && s.pence > 0);
      expect(planCurrency(stops)).toBe(currencies.size === 1 ? [...currencies][0] : stops.length === 0 ? "GBP" : null);
      expect(totals.pricedStops).toBe(valid.length);
      const label = routePriceLabel(totals);
      if (currencies.size > 1) {
        expect(totals.subtotalPence).toBeNull();
        expect(totals.pricePence).toBeNull();
        expect(label === null || !/[£€]/.test(label)).toBe(true);
        return;
      }
      const sum = valid.reduce((total, s) => total + (s.pence as number), 0);
      expect(totals.subtotalPence).toBe(valid.length ? sum : null);
      expect(totals.pricePence).toBe(valid.length === stops.length && valid.length ? sum : null);
      if (label !== null) expect(label.startsWith(formatMoneyPence(sum, totals.currency!))).toBe(true);
    }), run);
  });

  it("HELD: a plan stop prints its listed pint in the pub's own currency, and a euro stop wears no band", async () => {
    await fc.assert(fc.property(fc.boolean(), osmRef, fc.integer({ min: 1, max: 3000 }), (irish, ref, pence) => {
      const venueId = `venue-${irish ? "ie" : "uk"}-${ref}`;
      const venue = { id: venueId, name: "Pub", address: "", lat: 53.35, lng: -6.26, listedPint: { pence, observedAt: "2026-12-01", sourceLabel: null, sourceUrl: null } };
      const price = planStopPrice({ key: 1, venueId, venueName: "Pub", closure: null, alternatives: [] } as never, venue as never, null as never, true);
      expect(price?.text).toBe(formatMoneyPence(pence, irish ? "EUR" : "GBP"));
      expect(price?.pence).toBe(pence);
      if (irish) expect(price?.bandClass).toBe("");
    }), run);
  });
});

describe("currency: the published data", () => {
  it("HELD: every Irish price row is in euros with a venue-ie- id and no pound figure", () => {
    const rows = realIeRows();
    expect(rows.length).toBeGreaterThan(3900);
    for (const row of rows) {
      expect(row.venueId.startsWith("venue-ie-"), row.venueId).toBe(true);
      expect(row.currency).toBe("EUR");
      expect("priceGbp" in row).toBe(false);
      expect(typeof row.priceEur === "number" && row.priceEur > 0).toBe(true);
    }
  });

  it("HELD: a base pub is in euros exactly when its id starts venue-ie-, no euro pub has a pound estimate or a curated twin, and no curated venue is Irish", () => {
    for (const pub of realBasePubs()) {
      expect(pub.currency === "EUR", pub.id).toBe(pub.id.startsWith("venue-ie-"));
      expect(currencyForVenueId(pub.id)).toBe(pub.currency ?? "GBP");
      if (pub.currency === "EUR") {
        expect(pub.estimate, pub.id).toBeUndefined();
        expect(pub.curatedVenueId, pub.id).toBe("");
      }
    }
    for (const row of realSlimRows()) expect(currencyForVenueId(row.id)).toBe("GBP");
  });

  // This is the guard that keeps the cheaper-nearby search from comparing a euro price
  // with a pound price today. The code has no such guard (lib/cheaperNearbyMatch.ts:50).
  it("HELD: no priced euro pub stands within 1.5 km of a priced pound pub", () => {
    const priced = realBasePubs().filter((pub) => basePubPint(pub));
    const irish = priced.filter((pub) => pub.currency === "EUR");
    const northern = priced.filter((pub) => pub.currency !== "EUR" && pub.lng < -5.3 && pub.lat > 53.9 && pub.lat < 55.5);
    const pairs = irish.flatMap((a) => northern.filter((b) => haversineKm([a.lng, a.lat], [b.lng, b.lat]) <= 1.5).map((b) => `${a.id} ${b.id}`));
    expect(irish.length).toBeGreaterThan(900);
    expect(pairs).toEqual([]);
  });
});

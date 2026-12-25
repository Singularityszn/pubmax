// Estimates require a sampled basis and never become price authority.
// The baseline artifact and the UK price bundle are separate evidence sources.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { getCityCapabilityProfile } from "@/lib/cityCapabilities";
import { listEnabledCities } from "@/lib/cities";
import { validatePintIndexSnapshot } from "@/lib/pintIndex";
import { type EstimateBaselines } from "@/lib/priceEstimate";
import { authoritativeBundleRows, parseUkPriceBundleRows } from "@/lib/ukPriceBundle";
import { defined } from "@/__tests__/helpers/defined";

const ROOT = process.cwd();

function readJson(relativePath: string): unknown {
  return JSON.parse(readFileSync(join(ROOT, relativePath), "utf8"));
}

const baselines = readJson("public/data/price_estimates/baselines.json");
const bundleRows = parseUkPriceBundleRows(readJson("public/data/uk_prices/rows.json"));

describe("the estimate basis a city would need", () => {
  it("records a qualifying basis for every bundled estimate", () => {
    const boroughCodes = new Set(
      (baselines as EstimateBaselines).regions.map((region) => region.code),
    );
    const estimates = bundleRows.filter((row) => row.standing === "estimate");

    expect(estimates.length).toBeGreaterThan(0);
    for (const row of estimates) {
      const [basisKind, ...parts] = String(row.basis).split(":");
      const basisKey = parts.join(":");
      expect(row.sampleSize, row.venueId).toBeGreaterThanOrEqual(3);
      expect(["regional_baseline", "chain_menu", "nearby", "locality", "postcode_area", "nearest_region", "uk_median"], row.venueId).toContain(basisKind);
      expect(basisKey.length, row.venueId).toBeGreaterThan(0);
      if (basisKind === "regional_baseline") expect(boroughCodes.has(defined(basisKey)), row.venueId).toBe(true);
      if (basisKind === "nearby") expect(["0.8", "2"], row.venueId).toContain(basisKey);
      if (basisKind === "postcode_area") expect(basisKey, row.venueId).toMatch(/^[A-Z]{1,2}$/);
      if (basisKind === "nearest_region") expect(basisKey, row.venueId).toMatch(/^[A-Z]{1,2}$/);
      if (basisKind === "uk_median") expect(basisKey, row.venueId).toBe("UK");
    }
    const manchester = readJson("public/data/cities/manchester/venues_slim.json") as {
      rows: { id: string; kind?: string; cheapestPrice: number | null }[];
    };
    const unpriced = manchester.rows.filter((pub) => (!pub.kind || pub.kind === "pub") && pub.cheapestPrice === null);
    const estimatedPubs = new Set(estimates.filter((row) => row.category === "beer").map((row) => row.venueId));
    expect(unpriced.length).toBeGreaterThan(0);
    expect(unpriced.filter((pub) => !estimatedPubs.has(pub.id))).toEqual([]);
  });
});

describe("what a city's price capability may claim", () => {
  // A COLLECTION DATE IS THE LINE AN ESTIMATE CANNOT CROSS. A modelled figure
  // carries a `computedAt` — the day we did the arithmetic — and never a day
  // anybody collected a price. So a city switched on off the back of the
  // estimate engine would have nothing honest to put in `asOf`, and this is
  // what stops it being switched on anyway.
  it("owes a collection date wherever it claims prices at all", () => {
    for (const city of listEnabledCities()) {
      const prices = getCityCapabilityProfile(city.id).prices;
      if (prices.availability === "unavailable") {
        expect(prices.asOf, city.id).toBeNull();
        continue;
      }
      expect(prices.asOf, city.id).toEqual(expect.any(String));
      expect(Number.isFinite(Date.parse(prices.asOf as string)), city.id).toBe(true);
    }
  });
});

describe("a modelled figure and the Pint Index", () => {
  it("is dropped by the bundle's own authority reader, over the shipped rows", () => {
    const authoritative = authoritativeBundleRows(bundleRows);

    expect(authoritative.length).toBeGreaterThan(0);
    expect(authoritative.some((row) => row.standing === "estimate")).toBe(false);
    expect(authoritative.some((row) => row.lane === "estimate")).toBe(false);
  });

  // The static half of this fence is the ESLint rule in lib/priceAuthorityLint.mjs,
  // which stops lib/pintIndex.ts importing the engine. This is the
  // behavioural half: even handed one directly, the Index refuses it, because
  // its source vocabulary has three kinds and none of them is a model.
  it("is refused by the snapshot validator as a source the Index may cite", () => {
    const result = validatePintIndexSnapshot({
      schemaVersion: 1,
      snapshotId: "modelled",
      status: "published",
      generatedAt: new Date().toISOString(),
      observationWindow: null,
      classification: { version: "x", method: "point_in_polygon", sourceArtifact: "x", licence: "x" },
      sources: [
        {
          id: "estimate-1",
          kind: "estimate",
          publisher: "PubMaxx price estimate engine",
          sourceUrl: "https://pubmaxxing.com/how-we-estimate",
          licence: null,
        },
      ],
      observations: [],
      excluded: [],
    });

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.errors).toEqual(
      expect.arrayContaining([expect.stringContaining("has an unknown source kind")]),
    );
  });
});

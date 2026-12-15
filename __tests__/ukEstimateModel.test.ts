import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { collectRows } from "../scripts/build_uk_price_bundle.mjs";
import { CITIES } from "../scripts/fetch_city_osm_pubs.mjs";
import { isManagedChainPub } from "../scripts/lib/chainPubClassifier.mjs";
import { buildUkEstimateModel } from "../scripts/lib/ukEstimateModel.mjs";
import { loadUkEstimateModel } from "../scripts/lib/loadUkEstimateModel.mjs";
import { indexUkBeerEstimates } from "../scripts/lib/ukEstimateProjection.mjs";
import { isSampledPintEstimate } from "../lib/sampledPintEstimate";
import { defined } from "./helpers/defined";

describe("UK estimate model", () => {
  it("offers sampled estimates to every eligible curated-city pub, including pubs absent from the UK snapshot", async () => {
    const report = {
      droppedRefusedHost: 0, droppedOtherBranch: 0, droppedDemoFixture: 0,
      droppedUnresolvedVenue: 0, droppedInvalidRow: 0, droppedCategoryContradiction: 0,
      droppedOlderThanOnRecord: 0, droppedReadDatedOnPriced: 0, droppedReadDatedUnsourced: 0, pubsWithNoBasis: 0,
    };
    const { rows } = await collectRows(report, "2026-11-21T03:36:22.131Z");
    const estimates = indexUkBeerEstimates(rows);
    const missing: string[] = [];
    for (const city of Object.values(CITIES).filter((entry) => entry.enabled)) {
      const pack = JSON.parse(readFileSync(`public/data/cities/${city.id}/venues_slim.json`, "utf8"));
      for (const pub of pack.rows) {
        if ((!pub.kind || pub.kind === "pub") && pub.cheapestPrice === null && !estimates.has(pub.id)) missing.push(pub.id);
      }
    }
    // The coverage contract requires averages for unpriced pubs, including Dog & Partridge.
    expect(missing).toEqual([]);
    expect(estimates.get("venue-mcr-1ugo1eh")).toMatchObject({ computedAt: "2026-11-21T03:36:22.131Z" });
    expect(estimates.get("venue-mcr-1ugo1eh")!.sampleSize).toBeGreaterThanOrEqual(3);
    expect(report.droppedInvalidRow).toBe(0);
  });
  const samples = [
    { id: "a", lat: 53.480, lng: -2.240, priceGbp: 5, locality: "Manchester", postcode: "M1 1AA" },
    { id: "b", lat: 53.481, lng: -2.241, priceGbp: 6, locality: "Manchester", postcode: "M1 1AB" },
    { id: "c", lat: 53.482, lng: -2.242, priceGbp: 7, locality: "Manchester", postcode: "M1 1AC" },
  ] as const;
  const walk = [5, 6, 7, 8, 9].map((priceGbp, index) => ({ id: `w${index}`, lat: 53.481 + index * 0.001, lng: -2.24, priceGbp }));
  it("uses the median of five pubs within 800 m, never the pub's own spot", () => {
    const self = { id: "curated-twin", lat: 53.48, lng: -2.2401, priceGbp: 2 };
    expect(buildUkEstimateModel([self, ...walk])({ id: "target", lat: 53.48, lng: -2.24 })).toEqual({
      priceGbp: 7, basis: "nearby", sampleSize: 5, detail: 0.8,
    });
  });
  it("widens to 2 km when fewer than five pubs are within 800 m", () => {
    const wider = walk.map((sample, index) => ({ ...sample, lat: sample.lat + (index ? 0.012 : 0) }));
    expect(buildUkEstimateModel(wider)({ id: "target", lat: 53.48, lng: -2.24 })).toEqual({
      priceGbp: 7, basis: "nearby", sampleSize: 5, detail: 2,
    });
  });
  it.each(["nearby:0.8", "nearby:2"])("carries %s through the bundle projection", (basis) => {
    const input = { venueId: "local", category: "beer", standing: "estimate", priceGbp: 6, basis, sampleSize: 3, observedAt: "2026-11-21T00:00:00Z" };
    expect(indexUkBeerEstimates([input]).get("local")).toMatchObject({ basis: "nearby", detail: Number(basis.slice(7)) });
    expect(isSampledPintEstimate({ ...input, computedAt: input.observedAt })).toBe(true);
  });
  it("uses a stated locality after the nearby sample falls short", () => {
    expect(buildUkEstimateModel(samples)({ id: "target", lat: 53.55, lng: -2.3, locality: "Manchester" })).toEqual({
      priceGbp: 6, basis: "locality", sampleSize: 3, detail: "Manchester",
    });
  });
  it("uses the postcode area only when the locality is unknown", () => {
    expect(buildUkEstimateModel(samples)({ id: "target", lat: 53.55, lng: -2.3, postcode: "M9 1AA" })).toEqual({
      priceGbp: 6, basis: "postcode_area", sampleSize: 3, detail: "M",
    });
  });
  it("counts ten chain pubs as one independent, and still estimates from chains alone", () => {
    const chains = Array.from({ length: 12 }, (_, index) => ({ ...samples[0], id: `chain-${index}`, priceGbp: 3.5, chain: true }));
    const target = { id: "target", lat: 53.55, lng: -2.3, postcode: "M9 1AA" };
    expect(buildUkEstimateModel([...samples, ...chains])(target)).toEqual({
      priceGbp: 5, basis: "postcode_area", sampleSize: 15, detail: "M",
    });
    expect(buildUkEstimateModel(chains)(target)).toMatchObject({ priceGbp: 3.5, sampleSize: 12 });
  });
  it("names a managed chain pub by operator, website or menu page, not by its name alone", () => {
    expect(isManagedChainPub({ operator: "Sizzling Pubs" })).toBe(true);
    expect(isManagedChainPub({ website: "https://www.tobycarvery.co.uk/restaurants/x" })).toBe(true);
    expect(isManagedChainPub({ name: "The Plough" }, "https://www.sizzlingpubs.co.uk/x/menu")).toBe(true);
    expect(isManagedChainPub({ name: "The Ember Inn", operator: "Free House" })).toBe(false);
  });
  it("refuses a basis below the sample floor and counts each pub once", () => {
    const model = buildUkEstimateModel([samples[0], samples[0], samples[1]]);
    expect(model({ id: "target", lat: 53.48, lng: -2.24, locality: "Manchester", postcode: "M1 1AA" })).toBeNull();
  });
  it("uses the nearest sampled postcode region for a remote pub", () => {
    const farther = samples.map((sample) => ({ ...sample, id: `far-${sample.id}`, lat: 57, lng: -4, postcode: "IV1 1AA", priceGbp: 8 }));
    expect(buildUkEstimateModel([...farther, ...samples])({ id: "atlantic", lat: 49.91527, lng: -6.31716 })).toEqual({
      priceGbp: 6, basis: "nearest_region", sampleSize: 3, detail: "M",
    });
  });
  it("uses the UK median when no postcode region meets the sample floor", () => {
    const scattered = samples.map((sample, index) => ({ ...sample, postcode: ["M1 1AA", "IV1 1AA", null][index] }));
    expect(buildUkEstimateModel(scattered)({ id: "remote", lat: 49.9, lng: -6.3 })).toEqual({
      priceGbp: 6, basis: "uk_median", sampleSize: 3, detail: "UK",
    });
  });
  it("keeps a pub's dated price over its undated one, then the cheaper of two equal reads", () => {
    const [a, b, c] = samples;
    const north = { ...b, postcode: "IV1 1AA" };
    const now = Date.parse("2026-11-21T00:00:00Z");
    const model = buildUkEstimateModel([
      { ...a, priceGbp: 11 },
      { ...a, priceGbp: 5, observedAt: "2026-11-01" },
      { ...north, priceGbp: 9, observedAt: "2026-11-02T10:00:00Z" },
      { ...north, priceGbp: 6, observedAt: "2026-11-02T10:00:00Z" },
      { ...c, postcode: null },
    ], now);
    expect(model({ id: "remote", lat: 49.9, lng: -6.3 })).toEqual({
      priceGbp: 6, basis: "uk_median", sampleSize: 3, detail: "UK",
    });
  });
  it("excludes the target and invalid or duplicate records from the wider bases", () => {
    const model = buildUkEstimateModel([...samples, samples[0], { ...samples[0], id: "invalid", priceGbp: 99 }]);
    expect(model({ id: "a", lat: 49.9, lng: -6.3 })).toBeNull();
  });
  it.each(["nearest_region:M", "uk_median:UK"])("carries %s through the bundle projection", (basis) => {
    const input = { venueId: "remote", category: "beer", standing: "estimate", priceGbp: 6, basis, sampleSize: 3, observedAt: "2026-11-21T00:00:00Z" };
    const projected = indexUkBeerEstimates([input]).get("remote");
    expect(projected).toMatchObject({ priceGbp: 6, sampleSize: 3, computedAt: input.observedAt });
    const estimate = { ...input, computedAt: input.observedAt };
    expect(isSampledPintEstimate(estimate)).toBe(true);
  });
  it("uses the menu at build time and excludes Cheapest Pint from other pubs' estimates", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "uk-estimate-"));
    const write = (name: string, value: unknown) => {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), JSON.stringify(value));
    };
    for (const city of Object.values(CITIES).filter((entry) => entry.enabled)) write(`data/cities/${city.id}/osm_pubs.json`, { pubs: [] });
    const pubs = [5, 6, 7, 4.19, 4.19, 4.19].map((priceGbp, index) => ({
      osmId: `node/${index + 1}`, name: `Pub ${index + 1}`, lat: 53.48 + index * 0.002, lng: -2.24,
      locality: "Manchester", postcode: `M1 ${index + 1}AA`, priceGbp,
    }));
    write("data/osm/uk/uk_osm_pubs.json", { pubs });
    const london = [
      ...[5, 6, 7].map((price, index) => ({ id: `london-${index}`, priceSource: "Pint Prices", cheapestPrice: price })),
      { id: "london-cp", priceSource: "Cheapest Pint", cheapestPrice: 2.49 },
    ].map((row, index) => ({
      ...row, lat: 51.54 + index * 0.002, lng: -0.14, borough: "Camden", cheapestPint: "Carlsberg", measure: "pint", priceObservedAt: "2026-11-01",
    }));
    write("public/data/venues_slim.json", { rows: london });
    const bundleRows = pubs.map((pub, index) => {
      const cheapestPint = index >= 3;
      return {
        venueId: `venue-uk-n${index + 1}`, name: pub.name, category: "beer", priceGbp: pub.priceGbp, standing: "listed",
        lane: cheapestPint ? "listing-site" : "site-harvest",
        sourceUrl: cheapestPint ? `https://www.cheapestpint.uk/pub/pub-${index + 1}` : `https://pub-${index + 1}.example.co.uk/drinks`,
        publisher: cheapestPint ? "Cheapest Pint" : null,
        observedAt: "2026-11-01", basis: null, sampleSize: null, servingSize: "Pint", drinkLabel: "Carlsberg",
      };
    });
    bundleRows.push({ ...defined(bundleRows[1]), observedAt: "2026-12-02", priceGbp: 8 });
    const computedAt = "2026-12-01T00:00:00.000Z";
    const withListings = await loadUkEstimateModel(root, { bundleRows, computedAt });
    const withoutListings = await loadUkEstimateModel(root, { bundleRows: bundleRows.filter((row) => row.publisher === null), computedAt });
    const manchester = { id: "target-mcr", lat: 53.55, lng: -2.3, locality: "Manchester" };
    // The oracle is the median of the three pubs' own menu prices, £5, £6 and £7.
    expect(withListings.estimateFor(manchester)).toEqual({ priceGbp: 6, basis: "locality", sampleSize: 3, detail: "Manchester", computedAt });
    expect(withListings.estimateFor(manchester)).toEqual(withoutListings.estimateFor(manchester));
    const later = await loadUkEstimateModel(root, { bundleRows, computedAt: "2026-12-03T00:00:00.000Z" });
    expect(later.estimateFor(manchester)).toMatchObject({ priceGbp: 7, sampleSize: 3 });
    const camden = { id: "target-camden", lat: 51.6, lng: -0.2, locality: "Camden" };
    expect(withListings.estimateFor(camden)).toEqual({ priceGbp: 6, basis: "locality", sampleSize: 3, detail: "Camden", computedAt });
  });
});

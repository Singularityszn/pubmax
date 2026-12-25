import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { compactFairPintPayload } from "@/lib/slimListingPrices.mjs";
import { transitionFairPintPlan } from "@/lib/fairPintTransitions";
import { fairPence } from "@/lib/fairPintPricing";
import { priceEvidenceUsableForCeiling } from "@/lib/planRouteEvidence";
import { planPriceEvidenceForVenues } from "@/lib/planRouteEvidence.server";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { slimVenuesToPins } from "@/lib/slimPins";
import type { SlimVenue } from "@/lib/venuesSlim";

afterEach(() => vi.useRealTimers());
const now = Date.parse("2026-11-17T12:00:00Z");

describe("fair pint parity", () => {
  it("round trips source URLs, exact timestamps and existing pin metadata", () => {
    for (const url of ["https://www.pint-prices.com/pub/A%20B/C%20D", "https://www.pint-prices.com/pub/A B/C D", "https://example.com/pub", "https://www.pint-prices.com/pub/Street/A%20%26%20B"]) {
      const pin = { id: "a", name: "A & B", borough: "Camden", fairPint: [550, url, "2026-11-01T12:03:04.123Z"] as const, priceSource: "Pint Prices", priceObservedAt: "2026-11-01" };
      expect(rowsFromSlimPayload(compactFairPintPayload([pin, pin]))).toEqual([pin, pin]);
    }
  });
  it("packs a listing pint's drink, publisher and day into one cell table, losslessly", () => {
    const pin = (id: string, publisher: string) => ({
      id, name: id, borough: "Camden", cheapestPrice: 6.5, cheapestPint: "Guinness", measure: "pint", priceSource: publisher, priceObservedAt: "2026-12-01",
    });
    const pins = [pin("a", "Guinndex"), pin("b", "Guinndex"), pin("c", "PubWatch UK"), { ...pin("d", "Guinndex"), measure: "half" }];
    const packed = compactFairPintPayload(pins);
    expect(rowsFromSlimPayload(packed)).toEqual(pins);
    expect(JSON.stringify(packed.rows).match(/Guinndex|Guinness|2026-12-01/g)).toHaveLength(3);
  });
  it("round trips a nearby estimate, amenity flags and a borough that repeats the locality", () => {
    const estimate = { priceGbp: 5.85, basis: "nearby:0.8", sampleSize: 7, computedAt: "2026-12-05T17:01:18.000Z" };
    const rows = [
      { id: "local", borough: "Lambeth", locality: "Lambeth", cheapestPrice: null, estimate, filterHints: { amenities: { food: true, pool: false } } },
      { id: "wide", borough: "Lambeth", locality: "Brixton", cheapestPrice: null, estimate: { ...estimate, basis: "nearby:2" } },
      { id: "none", borough: null, locality: null, cheapestPrice: null },
    ];
    const payload = compactFairPintPayload(rows);
    expect(JSON.stringify(payload)).not.toMatch(/nearby|"food"|"Lambeth".*"Lambeth".*"Lambeth"/);
    expect(rowsFromSlimPayload(payload)).toEqual(rows);
  });

  it.each([now, now + 61 * 86400000])("matches every shipped cell at three ceilings at %s", async (observedNow) => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(observedNow);
    const root = path.join(__dirname, "../public/data");
    const manifest = JSON.parse(readFileSync(path.join(root, "venues_slim.manifest.json"), "utf8"));
    const rows: SlimVenue[] = manifest.shards.flatMap((shard: { url: string }) => {
      const payload = JSON.parse(readFileSync(path.join(root, path.basename(shard.url)), "utf8"));
      return rowsFromSlimPayload(payload) as SlimVenue[];
    });
    expect(manifest.shards.some((shard: { core: boolean }) => shard.core)).toBe(true);
    expect(rows.length).toBeGreaterThan(0);
    const evidence = await planPriceEvidenceForVenues(rows.map((row) => ({ ...row, area: row.borough })), observedNow);
    expect(evidence.get("venue-1fabngq")).toEqual({ pence: null, source: null, confidenceState: "unknown" });
    const pins = slimVenuesToPins(rows);
    expect(pins.length).toBeGreaterThan(0);
    expect(pins.some((pin) => pin.id === "venue-1fabngq")).toBe(false);
    const mismatches = [400, 550, 700].flatMap((ceiling) => pins.flatMap((row) => {
      const price = evidence.get(row.id)!;
      const expected = priceEvidenceUsableForCeiling(price) && price.pence! <= ceiling;
      return ((fairPence(row, observedNow) ?? Infinity) <= ceiling) === expected ? [] : [`${row.id}:${ceiling}`];
    }));
    expect(mismatches).toEqual([]);
  });
});
it("ignores superseded draw results and keeps the last route on failure", () => {
  const first = { phase: "dial" as const, request: 0, last: null, error: "", retryAt: 0 };
  const pending = transitionFairPintPlan(first, { type: "draw", request: 2 });
  const last = { generated: {} as import("@/lib/fairPint").FairPintGenerated, pence: 530, start: "2026-11-17T18:00", startIso: "2026-11-17T18:00:00.000Z" };
  expect(transitionFairPintPlan(pending, { type: "drawn", request: 1, last })).toBe(pending);
  const result = transitionFairPintPlan(pending, { type: "drawn", request: 2, last });
  const revalidating = transitionFairPintPlan(result, { type: "draw", request: 3 });
  const failed = transitionFairPintPlan(revalidating, { type: "failed", request: 3, error: "No connection", retryAt: 0 });
  expect(failed.last).toBe(last);
  expect(failed.phase).toBe("result");
});

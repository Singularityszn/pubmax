import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  citableNationalBenchmarks,
  isValidNationalPintBenchmark,
  NATIONAL_PINT_BENCHMARKS,
  type NationalPintBenchmark,
} from "@/lib/nationalPintBenchmarks";
import {
  buildLeagueTable,
  validatePintIndexSnapshot,
} from "@/lib/pintIndex";
import { defined } from "@/__tests__/helpers/defined";

const ROOT = resolve(__dirname, "..");

const shipped = citableNationalBenchmarks(NATIONAL_PINT_BENCHMARKS);

describe("national yardstick: citation", () => {

  it("states what was measured on every row, and never just 'a pint'", () => {
    // The honesty rule that costs the most to break: a national cask-ale
    // average and a London pint are different measurements, so the drink and
    // the geography have to be on screen, not in a footnote.
    for (const row of shipped) {
      expect(row.measure.toLowerCase()).toMatch(/pint|ale|lager|beer/);
      expect(row.measure.toLowerCase()).toContain("uk-wide");
      expect(row.method.trim().length).toBeGreaterThan(0);
    }
  });
});

describe("national yardstick: the shape fence", () => {
  it("exposes nothing a price merge or the Index could mistake for our own", () => {
    for (const row of shipped) {
      for (const forbidden of [
        "venueId", "venueName", "pricePence", "observedAt", "observedOn",
        "boroughCode", "boroughName", "cheapestPrice", "priceBand", "sourceId",
      ]) {
        expect(row, `${row.id} must not carry ${forbidden}`).not.toHaveProperty(forbidden);
      }
    }
  });

  it("cannot be validated as a Pint Index snapshot", () => {
    // The blunt version of the rule: hand the Index this data and it refuses.
    const result = validatePintIndexSnapshot({
      schemaVersion: 1,
      snapshotId: "national",
      status: "published",
      generatedAt: "2026-07-27T00:00:00.000Z",
      observationWindow: { start: "1990-01-01T00:00:00.000Z", end: "2026-07-27T00:00:00.000Z" },
      classification: {},
      sources: shipped.map((row) => ({ id: row.id, publisher: row.publisher, sourceUrl: row.sourceUrl, licence: null, kind: "national" })),
      observations: shipped.map((row) => ({ ...row, pricePence: Math.round(defined(row.figures[0]).priceGbp * 100) })),
      excluded: [],
    });
    expect(result.ok).toBe(false);
  });
});

describe("national yardstick: published artifacts", () => {
  it("is absent from the published editions and the live snapshot on disk", () => {
    const files = [
      join(ROOT, "public/data/pint_index_snapshot.json"),
      ...readdirSync(join(ROOT, "public/data/pint_index"))
        .filter((f) => f.endsWith(".json"))
        .map((f) => join(ROOT, "public/data/pint_index", f)),
    ];
    for (const file of files) {
      const raw = readFileSync(file, "utf8");
      for (const row of shipped) {
        expect(raw, `${file} must not cite a national source`).not.toContain(row.sourceUrl);
      }
    }
  });
});

describe("national yardstick: the module", () => {
  const row: NationalPintBenchmark = {
    id: "test",
    measure: "a draught pint, UK-wide",
    figures: [{ priceGbp: 5, period: "May 2026", year: 2026 }],
    publisher: "A Publisher",
    publishedOn: "2026-05-21",
    sourceUrl: "https://example.com/a",
    method: "its own survey",
  };

  it("drops a row with no publisher, no link, no day or no measure", () => {
    expect(isValidNationalPintBenchmark(row)).toBe(true);
    expect(isValidNationalPintBenchmark({ ...row, publisher: " " })).toBe(false);
    expect(isValidNationalPintBenchmark({ ...row, measure: "" })).toBe(false);
    expect(isValidNationalPintBenchmark({ ...row, method: "" })).toBe(false);
    expect(isValidNationalPintBenchmark({ ...row, sourceUrl: "http://example.com" })).toBe(false);
    expect(isValidNationalPintBenchmark({ ...row, publishedOn: "2026-5-21" })).toBe(false);
    expect(isValidNationalPintBenchmark({ ...row, publishedOn: "2026-02-31" })).toBe(false);
    expect(isValidNationalPintBenchmark({ ...row, figures: [] })).toBe(false);
    expect(isValidNationalPintBenchmark({ ...row, figures: [{ priceGbp: 0, period: "x", year: 2026 }] })).toBe(false);
    expect(isValidNationalPintBenchmark({ ...row, figures: [{ priceGbp: 5, period: "x", year: 2026 }, { priceGbp: 6, period: "y", year: 2027 }, { priceGbp: 7, period: "z", year: 2028 }] })).toBe(false);
  });

  it("refuses a two-figure row entered newest first", () => {
    // The type says oldest first and the arc trusts it, so a reversed pair
    // would print "Down £3.61 since then." beside a real citation. The guard
    // drops the row rather than letting the page make that claim.
    const reversed = {
      ...row,
      figures: [
        { priceGbp: 4.83, period: "January 2025", year: 2025 },
        { priceGbp: 1.22, period: "1990", year: 1990 },
      ],
    };
    expect(isValidNationalPintBenchmark(reversed)).toBe(false);
    expect(citableNationalBenchmarks([reversed])).toEqual([]);
    expect(isValidNationalPintBenchmark({ ...row, figures: [...reversed.figures].reverse() })).toBe(true);
    // The same year twice is a pair, not a reversal: two figures published for
    // one year stay legal.
    expect(isValidNationalPintBenchmark({
      ...row,
      figures: [
        { priceGbp: 5, period: "January 2026", year: 2026 },
        { priceGbp: 5.2, period: "May 2026", year: 2026 },
      ],
    })).toBe(true);
  });
});

describe("the dearest end", () => {
  const observation = (
    venueId: string,
    pubName: string,
    borough: [string, string],
    pricePence: number,
  ) => ({
    venueId, pubName,
    boroughCode: borough[0], boroughName: borough[1],
    pricePence, observedAt: "2026-07-02T00:00:00.000Z", sourceId: "s",
  });
  const HACKNEY: [string, string] = ["hackney", "Hackney"];
  const CAMDEN: [string, string] = ["camden", "Camden"];
  const rows = buildLeagueTable({
    observations: [
      observation("a", "Cheap A", HACKNEY, 500),
      observation("b", "Dear B", HACKNEY, 700),
      // Camden averages lower than Hackney and its dearest pint is cheaper too,
      // so the two orderings come out reversed. That disagreement is the whole
      // reason the second view exists.
      observation("c", "Cheap C", CAMDEN, 300),
      observation("d", "Dear D", CAMDEN, 600),
    ],
  } as never);

  it("names the pub behind the dearest figure, the way the cheapest one does", () => {
    const hackney = rows.find((row) => row.slug === "hackney")!;
    expect(hackney.minPubName).toBe("Cheap A");
    expect(hackney.maxPubName).toBe("Dear B");
    expect(hackney.maxGbp).toBe(7);
  });
});

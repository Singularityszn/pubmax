import { spawnSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import {
  checkRowArithmetic,
} from "@/scripts/spoonme/import-report.mjs";
import { rankByUnits } from "@/lib/spoonsValueRank";

const ROOT = process.cwd();

it("refuses the live import before fetching an unregistered source", () => {
  const script = `globalThis.fetch = async () => { throw new Error('MOCK_FETCH_REACHED'); };
    process.argv = [process.execPath, process.cwd() + '/scripts/spoonme/import-report.mjs', '--dry-run'];
    await import('./scripts/spoonme/import-report.mjs');`;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: ROOT, encoding: "utf8" });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('sourcePolicy: no open-data source "spoonme"');
  expect(result.stderr).not.toContain("MOCK_FETCH_REACHED");
});

// The importer is what stands between somebody else's table and our pages, so
// its refusals are the interesting half. A row it cannot vouch for is
// QUARANTINED and never repaired: a corrected figure would be a number the
// source never stated.

describe("the basket rule", () => {
  const good = {
    pence: 995,
    milliunits: 12_785,
    drinkCount: 5,
    lines: [
      {
        name: "Stowford Press Apple cider",
        servingLabel: "Pint",
        quantity: 5,
        glasses: 5,
        linePricePence: 995,
        lineMilliunits: 12_785,
      },
    ],
  };

  it("accepts a basket whose own lines add up", () => {
    expect(checkRowArithmetic(good, 1000)).toBeNull();
  });

  it("refuses a basket that costs more than it says", () => {
    const row = { ...good, pence: 900 };
    expect(checkRowArithmetic(row, 1000)).toMatch(/basket costs 995p, row states 900p/);
  });

  it("refuses a basket holding units it did not add up", () => {
    const row = { ...good, milliunits: 20_000 };
    expect(checkRowArithmetic(row, 1000)).toMatch(/milliunits/);
  });
});

describe("the rank rule", () => {
  it("ties on units alone, because a tenner buys the same either way", () => {
    // The two pubs hand over identical units; one has 3p left over. That is
    // not a better answer to the question, so they share a rank.
    const ranks = rankByUnits([
      { id: "a", milliunits: 15_000, pence: 999 },
      { id: "b", milliunits: 15_000, pence: 996 },
      { id: "c", milliunits: 10_000, pence: 999 },
    ]);
    expect(ranks.get("a")).toBe(1);
    expect(ranks.get("b")).toBe(1);
    expect(ranks.get("c")).toBe(3);
  });
});

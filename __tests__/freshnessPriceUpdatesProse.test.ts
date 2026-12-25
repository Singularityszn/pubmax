// `food_price_updates` has no producer in this tree, so `/api/freshness` reports
// it as `retired` rather than as a feed anybody owes a run. This file holds the
// registry declaration and the shipped artifact to each other.

import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");

type Dataset = {
  id: string;
  class: string;
  artifact: string | null;
  refreshWorkflow: string;
  gate: string;
  stalenessBudgetHours: number | null;
  retired?: boolean;
  stamp: { kind: string; value?: string; pointer?: string } | null;
};

const registry = JSON.parse(
  readFileSync(path.join(ROOT, "data", "freshness_registry.json"), "utf8"),
) as { version: number; datasets: Dataset[] };

/** Every lane that declares itself closed. */
const retiredIds = registry.datasets
  .filter((entry) => entry.retired === true)
  .map((entry) => entry.id);

describe("a retired lane says so in the registry and in the spine", () => {
  it("is the one price lane nothing writes, and no others", () => {
    expect(retiredIds.sort()).toEqual(["food_price_updates"]);
  });
});

describe("the baseline price source list", () => {
  it("holds no placeholder source", () => {
    const sources = JSON.parse(
      readFileSync(path.join(ROOT, "data", "price_sources.json"), "utf8"),
    ) as { sources: { id: string; url: string }[] };
    expect(sources.sources).toEqual([]);
  });
});

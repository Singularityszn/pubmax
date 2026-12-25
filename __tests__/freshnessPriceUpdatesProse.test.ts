// `food_price_updates` has no producer in this tree, so `/api/freshness` reports
// it as `retired` rather than as a feed anybody owes a run. This file holds the
// registry declaration and the shipped artifact to each other.

import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { evaluateFreshness } from "@/scripts/check_freshness.mjs";
import { evaluateDataset, hasBreach } from "@/lib/freshness";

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

function dataset(id: string): Dataset {
  const found = registry.datasets.find((entry) => entry.id === id);
  expect(found, `registry holds ${id}`).toBeDefined();
  return found as Dataset;
}

/** Every lane that declares itself closed. */
const retiredIds = registry.datasets
  .filter((entry) => entry.retired === true)
  .map((entry) => entry.id);

describe("a retired lane says so in the registry and in the spine", () => {
  it("is the one price lane nothing writes, and no others", () => {
    expect(retiredIds.sort()).toEqual(["food_price_updates"]);
  });

  it("carries no staleness budget, because nobody can be late for nothing", () => {
    for (const id of retiredIds) {
      expect(dataset(id).stalenessBudgetHours, id).toBeNull();
    }
  });

  it("evaluates as retired against the shipped artifact, and never as a breach", async () => {
    // Run through the real CLI checker with the artifacts on disk and a clock
    // far past any budget either lane ever carried, so the proof is the
    // classification rather than a sentence in the registry.
    const { results, breached } = await evaluateFreshness({
      now: new Date("2030-01-01T00:00:00Z"),
      rootDir: ROOT,
      registry: { ...registry, datasets: retiredIds.map(dataset) },
    });
    expect(results.map((row) => row.id).sort()).toEqual(retiredIds.sort());
    for (const row of results) {
      expect(row.status, row.id).toBe("retired");
      expect(["fresh", "stale", "untracked", "snapshot"]).not.toContain(row.status);
      // The date the artifact carries still rides along: a reader is owed it
      // even when no refresh is.
      expect(row.observedAt, row.id).not.toBeNull();
    }
    expect(breached).toBe(false);
  });

  it("keeps the artifact's own integrity: a stamp that stops resolving is still a breach", () => {
    // Retiring a lane retires its REFRESH. `food_price_updates` is a 3 MB pack
    // the venue Menu tab reads, so "the file that ships has gone missing" must
    // stay the finding it always was.
    const food = dataset("food_price_updates");
    const missing = evaluateDataset(
      food as never,
      null,
      new Date("2030-01-01T00:00:00Z"),
      "Artifact public/data/food_price_updates/latest.json is not present at runtime, so its age cannot be measured.",
    );
    expect(missing.status).toBe("unknown");
    expect(hasBreach([missing])).toBe(true);
  });

  it("names no fixed collection day, because a typed date rots", () => {
    for (const id of retiredIds) {
      expect(dataset(id).refreshWorkflow, id).not.toMatch(/\b20\d\d-\d\d-\d\d\b/);
    }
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

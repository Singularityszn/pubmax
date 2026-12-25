import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  bandFromHeritageStructureProbability,
  HERITAGE_STRUCTURE_ACCEPT_THRESHOLD,
} from "@/lib/heritageListingStructure";

const FIXTURE_PROBS = path.join(
  process.cwd(),
  "__tests__/fixtures/typesafe/heritage-structure-probabilities.json",
);

describe("recorded heritage-structure thresholds", () => {
  const doc = JSON.parse(readFileSync(FIXTURE_PROBS, "utf8")) as {
    caseCount: number;
    model: string;
    acceptThreshold: number;
    refuseThreshold: number;
    cases: Array<{
      id: string;
      labelListingIsPubBuilding: boolean;
      labelSource: string;
      probability: number;
      band: string;
    }>;
  };
  const hand = doc.cases.filter((row) => row.labelSource === "hand");

  it("keeps every adjacent-structure listing clear of the accept threshold", () => {
    const adjacent = hand.filter((row) => !row.labelListingIsPubBuilding);
    expect(adjacent.length).toBeGreaterThanOrEqual(4);
    for (const row of adjacent) {
      expect(row.probability, row.id).toBeLessThan(HERITAGE_STRUCTURE_ACCEPT_THRESHOLD);
      expect(bandFromHeritageStructureProbability(row.probability), row.id).not.toBe("accept");
      expect(row.band, row.id).not.toBe("accept");
    }
  });
});

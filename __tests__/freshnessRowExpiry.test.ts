// A DATASET WHOSE ROWS CARRY THEIR OWN EXPIRY IS STALE WHEN EVERY ROW HAS EXPIRED.
//
// late_food_evidence was dated only by its file's `generatedAt`, a 2,160h
// neglect budget, while every one of its rows carries a 30-day `expiresAt` that
// lib/lateFood.ts enforces at request time. All twenty expired on 2026-08-16, so
// from 17 August /api/late-food and both plan-ending builders answered with no
// late food at all, and the freshness gate read the file at 1,939h of 2,160h and
// called it a snapshot. The file was inside its budget; nothing in it could be
// served.
//
// A dataset that declares `rowExpiry` (a path to each row's own expiry, `*`
// walking an array or an object's values) is judged by its rows too: once the
// LATEST row expiry has passed, no row is servable and the dataset is stale,
// whatever its file stamp says. A declared path that finds no dated row is
// unknown, because the audit cannot see what it was told to look at. Both
// readers reach the same verdict.
//
// A PARTLY lapsed row set is named, never hidden. After the 2026-10-17
// re-review 12 of 20 rows kept their August expiry, lib/lateFood.ts refused
// them, and the gate still read the dataset fresh. The captain ruled the same
// day that a partial lapse moves no status: the detail line names the count
// ("12 of 20 rows past their own expiry") in both readers, and the CLI prints
// it under its own heading. It fails nothing.

import { describe, expect, it } from "vitest";

import {
  evaluateDataset,
  type FreshnessDataset,
} from "@/lib/freshness";

const ARTIFACT = "public/data/row_expiry_lane.json";
const PATH = "areas.*.options.*.source.expiresAt";

function lane(overrides: Partial<FreshnessDataset> = {}): FreshnessDataset {
  return {
    id: "row_expiry_lane",
    label: "Row expiry lane",
    class: "episodic",
    artifact: ARTIFACT,
    stamp: { kind: "field", pointer: "generatedAt" },
    cadence: "episodic",
    stalenessBudgetHours: 2160,
    refreshWorkflow: "manual",
    gate: "none",
    rowExpiry: PATH,
    ...overrides,
  };
}

describe("evaluateDataset with rowExpiry", () => {
  const observedAt = "2026-07-27T12:00:00.000Z";

  it("is stale once every row has expired, even inside the file budget", () => {
    const result = evaluateDataset(lane(), observedAt, new Date("2026-08-17T20:00:00Z"), null, {
      rows: 20,
      expired: 20,
      latestExpiresAt: "2026-08-16T22:30:00.000Z",
    });
    expect(result.status).toBe("stale");
    expect(result.detail).toContain("20 rows");
    expect(result.detail).toContain("2026-08-16T22:30:00.000Z");
  });
});

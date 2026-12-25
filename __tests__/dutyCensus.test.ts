import { describe, expect, it, vi } from "vitest";

import { ISR_EXPIRE_SECONDS } from "@/lib/cdnDocumentEdge.mjs";
import { loadDutyCensusView } from "@/lib/dutyCensus.server";
import { matchDutyPrices, type DutyComparisonDrop } from "@/lib/dutyComparison";
import {
  DUTY_CENSUS_RISES_AT,
  DUTY_CENSUS_STARTS_AT,
  type DutyCensusDrop,
} from "@/lib/dutyCensus";

const { countDrops } = vi.hoisted(() => ({ countDrops: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/dutyCensusStore.server", () => ({ dutyCensusStore: () => ({ count: countDrops }) }));
vi.mock("@/lib/log", () => ({ log: vi.fn() }));

const START = Date.parse(DUTY_CENSUS_STARTS_AT);
const RISE = Date.parse(DUTY_CENSUS_RISES_AT);
const HOUR = 3_600_000;

describe("loadDutyCensusView", () => {
  it.each([
    ["2027-01-31T22:54:59.999Z", true],
    ["2027-01-31T22:55:00Z", false],
  ] as const)("uses the clock after the count finishes at %s", async (finishedAt, open) => {
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-31T22:54:00Z"));
    countDrops.mockImplementationOnce(async () => {
      now.mockReturnValue(Date.parse(finishedAt));
      return 12;
    });
    try {
      const view = await loadDutyCensusView(ISR_EXPIRE_SECONDS * 1000);
      if (open) expect(view).toMatchObject({ count: 12 });
      else expect(view).toBeNull();
    } finally {
      now.mockRestore();
    }
  });
});

function drop(overrides: Partial<DutyCensusDrop> = {}): DutyCensusDrop {
  return {
    status: "visible",
    visibility: "public",
    priceGbp: 5.4,
    provenance: "contributor",
    createdAt: new Date(START + HOUR).toISOString(),
    ...overrides,
  };
}

describe("February duty comparisons", () => {
  const priced = (id: string, at: number, changes: Partial<DutyComparisonDrop> = {}): DutyComparisonDrop => ({
    ...drop(), id, createdAt: new Date(at).toISOString(), venueId: "fake-moon-arms",
    drink: "Pretend Moon Mild", measure: "pint", priceGbp: 1.11, era: "", ...changes,
  });
  const before = priced("fake-before", RISE - 1);
  const after = priced("fake-after", RISE, { priceGbp: 2.22, visibility: "anonymous" });

  it("uses the nearest eligible logs on either side, in whole pennies, including midnight", () => {
    const results = matchDutyPrices([
      priced("fake-later", RISE + HOUR), after, priced("fake-earlier", START), before,
    ], RISE + HOUR);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      before: { id: before.id, createdAt: before.createdAt, priceGbp: 1.11 },
      after: { id: after.id, createdAt: after.createdAt, priceGbp: 2.22 },
      deltaPence: 111,
    });
    expect(matchDutyPrices([before, after], RISE - 1)).toEqual([]);
  });

  it("keeps an unchanged price and compares a labelled serving without scaling", () => {
    const serving = { measure: "other" as const, measureLabel: "Fake schooner" };
    const [pair] = matchDutyPrices([
      { ...before, ...serving }, { ...after, ...serving, drink: "  pretend MOON   mild", priceGbp: 1.11 },
    ], RISE);
    expect(pair).toMatchObject({ serving: "Fake schooner", deltaPence: 0 });
  });

  it("hides unmatched, undated, private and ambiguous evidence", () => {
    for (const changes of [
      { venueId: "fake-second-arms" }, { drink: "Pretend Moon Mild Zero" }, { measure: "half" },
      { visibility: "friends" }, { status: "hidden" }, { provenance: "demo" }, { priceGbp: null },
      { era: "The 1980s" }, { createdAt: "broken" }, { createdAt: new Date(RISE + 1).toISOString() },
    ] satisfies Partial<DutyComparisonDrop>[]) {
      expect(matchDutyPrices([before, { ...after, ...changes }], RISE)).toEqual([]);
    }
    for (const changes of [{ drink: "Lager" }, { drink: "Beer" }, { drink: "Guest ale" }, { drink: "Pint of IPA" }, { measure: "other" as const }]) {
      expect(matchDutyPrices([{ ...before, ...changes }, { ...after, ...changes }], RISE)).toEqual([]);
    }
    expect(matchDutyPrices([priced("too-old", START - 1), after], RISE)).toEqual([]);
    expect(matchDutyPrices([before, after, { ...after, id: "fake-split", priceGbp: 3.33 }], RISE)).toEqual([]);
  });
});

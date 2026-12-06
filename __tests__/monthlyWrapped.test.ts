import { describe, expect, it } from "vitest";
import { londonMonthWindow } from "@/lib/londonMonthWindow";

import { lastWrappedMonth, monthlyWrapped, wrappedBenchmark, type WrappedDrop } from "@/lib/monthlyWrapped";
import type { ArchivedPintIndexSnapshot } from "@/lib/pintIndexArchive";

const month = "2026-07";
const drop = (change: Partial<WrappedDrop> = {}): WrappedDrop => ({
  venueId: "fake-local", createdAt: "2026-07-14T12:00:00Z", priceGbp: 4.5, drink: "Test lemonade", measure: "pint", ...change,
});
const base = {
  month, visits: [], checkIns: [], drops: [], companyDays: [], benchmark: null,
  canonical: (id: string) => id === "fake-old" ? "fake-local" : id,
  isLondonPub: (id: string) => id === "fake-local",
};
function edition(count: number) {
  const observations = Array.from({ length: count }, (_, i) => ({
    venueId: `test-venue-${i}`, observedAt: month + "-17T12:00:00Z", pricePence: 600,
  }));
  return { status: "published", observations, archive: { month, publishedAt: "2026-08-03T12:00:00Z", revision: 2 } } as ArchivedPintIndexSnapshot;
}
describe("monthly Wrapped", () => {
  it("uses closed London months, including year rollover and the BST boundary", () => {
    expect(lastWrappedMonth(new Date("2026-07-31T23:15:00Z"))).toBe("2026-07");
    expect(lastWrappedMonth(new Date("2027-01-01T10:00:00Z"))).toBe("2026-12");
    expect(londonMonthWindow("2026-10").instants).toEqual({
      from: "2026-09-30T23:00:00.000Z", until: "2026-11-01T00:00:00.000Z",
    });
  });

  it("counts dated visits once per canonical pub and groups priced drink logs on London time", () => {
    const result = monthlyWrapped({ ...base,
      visits: [{ venueId: "fake-old", visitedOn: "2026-07-20" }],
      checkIns: [{ venueId: "fake-local", checkedAt: "2026-06-30T23:15:00Z" }, { venueId: "fake-other", checkedAt: "2026-07-13T20:00:00Z" }],
      drops: [drop(), drop({ drink: "  TEST  lemonade " }), drop({ drink: "Fake lager" }), drop({ drink: "Fake lager", createdAt: "2026-07-31T23:10:00Z" })],
      companyDays: ["2026-07-20", "2026-07-20", "2026-06-10"],
    });
    expect(result).toEqual({ month, pubs: 2, topDrink: "Test lemonade", savings: null, crewDays: ["2026-07-20"] });
    expect(monthlyWrapped({ ...base, drops: [drop(), drop({ drink: "Fake lager" })] }).topDrink).toBeNull();
  });

  it("omits a missing or mismatched benchmark and requires enough distinct index pubs", () => {
    expect(wrappedBenchmark(month, null)).toBeNull();
    expect(wrappedBenchmark("2026-06", edition(30))).toBeNull();
    const small = edition(29);
    small.observations.push(small.observations[0]!);
    expect(wrappedBenchmark(month, small)).toBeNull();
    expect(wrappedBenchmark(month, { ...edition(30), status: "partial" })).toBeNull();
    expect(monthlyWrapped({ ...base, drops: [drop()] }).savings).toBeNull();
  });

  it("compares only priced London pints from that month against the dated edition", () => {
    const benchmark = wrappedBenchmark(month, edition(30));
    const result = monthlyWrapped({ ...base, benchmark, drops: [
      drop({ venueId: "fake-old" }), drop({ measure: "half" }), drop({ venueId: "fake-elsewhere" }),
      drop({ priceGbp: 7 }), drop({ priceGbp: null }), drop({ createdAt: "2026-08-01T14:00:00Z" }),
    ] });
    expect(result.savings).toMatchObject({ amountGbp: 1.5, pints: 1, averageGbp: 6, sampleSize: 30, publishedDay: "2026-08-03", revision: 2 });
  });
});

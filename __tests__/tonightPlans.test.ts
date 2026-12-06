import { describe, expect, it } from "vitest";

import { tonightPlans } from "@/lib/tonightPlans";

const NOW = Date.parse("2026-12-05T18:00:00.000Z");
const plan = (id: string, startTime: string) => ({ id, title: id, startTime });

describe("tonightPlans", () => {
  it("leads with the soonest plan that has not finished, and lists the rest soonest first", () => {
    const { lead, others } = tonightPlans([
      plan("next-week", "2026-12-12T19:00:00.000Z"),
      plan("tonight", "2026-12-05T19:00:00.000Z"),
      plan("tomorrow", "2026-12-06T19:00:00.000Z"),
    ], NOW);
    expect(lead?.id).toBe("tonight");
    expect(others.map((row) => row.id)).toEqual(["tomorrow", "next-week"]);
  });

  it("keeps a plan that started an hour ago as the lead, and drops last night's", () => {
    const { lead, others } = tonightPlans([
      plan("last-night", "2026-12-04T19:00:00.000Z"),
      plan("on-now", "2026-12-05T17:00:00.000Z"),
    ], NOW);
    expect(lead?.id).toBe("on-now");
    expect(others).toEqual([]);
  });

  it("never leads with a plan whose start cannot be read", () => {
    expect(tonightPlans([plan("broken", "not a date")], NOW)).toEqual({ lead: null, others: [] });
  });

  it("lists at most three other plans", () => {
    const rows = [1, 2, 3, 4, 5].map((day) => plan(`d${day}`, `2026-12-${String(5 + day).padStart(2, "0")}T19:00:00.000Z`));
    expect(tonightPlans(rows, NOW).others).toHaveLength(3);
  });
});

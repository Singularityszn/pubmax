import { describe, expect, it } from "vitest";
import { countPourPubs, snapPourBudget } from "@/lib/landingPourData";
import { buildPourMapHref } from "@/lib/landingPourLinks";

describe("landing pour budgets and counts", () => {
  it("snaps budgets to ten pence before handing them to the map", () => {
    expect(snapPourBudget(505)).toBe(510);
    expect(buildPourMapHref("beer", 505)).toContain("max=5.10");
  });

  it("counts every pub at or below the cap, including prices between steps", () => {
    expect(countPourPubs({ 300: 2, 310: 3, 320: 1 }, 310)).toBe(5);
    expect(countPourPubs({ 300: 2, 310: 3, 320: 1 }, 300)).toBe(2);
  });
});

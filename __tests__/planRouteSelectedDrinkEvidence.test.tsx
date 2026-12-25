import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/plan/PlanRouteMiniMap", () => ({ default: () => null }));

import PlanRoute from "@/components/plan/PlanRoute";

const base = { venueId: "venue-a", venueName: "The George", position: 0 };

describe("saved Plan route price display", () => {
  it.each([
    ["wine", 550, "2026-09-25T12:00:00.000Z", "Wine · <b>£5.50</b>", "Reported 25 September 2026"],
    ["cocktail", 850, "2026-09-26T12:00:00.000Z", "Cocktails · <b>£8.50</b>", "Reported 26 September 2026"],
  ] as const)("dates a saved %s report without treating an unknown serving as a total", (category, pence, reportedAt, expected, report) => {
    const html = renderToStaticMarkup(<PlanRoute
      planId="6ab5ca40-836b-4970-9477-d1779fdd31ab"
      startTime="2026-09-30T18:00:00.000Z"
      drink={{ drinkCategory: category, zeroProof: false }}
      stops={[{ ...base, selectedDrinkPriceEvidence: {
        category, pence, serving: null, source: "community", reportedAt,
      } }]}
    />);

    expect(html).toContain(expected);
    expect(html).not.toContain("a head");
    expect(html).toContain(report);
    expect(html).not.toContain("Serving size not recorded");
  });

  it("says No price yet for a stop with no price in the plan's drink", () => {
    const html = renderToStaticMarkup(<PlanRoute
      planId="6ab5ca40-836b-4970-9477-d1779fdd31ab"
      startTime="2026-09-30T18:00:00.000Z"
      drink={{ drinkCategory: "gin", zeroProof: false }}
      listedPints={new Map([["venue-a", { pence: 590, sourceLabel: null, sourceUrl: null, observedAt: null }]])}
      stops={[{ ...base, selectedDrinkPriceEvidence: {
        category: "wine", pence: 550, serving: null, source: "community", reportedAt: "2026-09-25T12:00:00.000Z",
      } }]}
    />);

    expect(html).toContain("Gin · No price yet");
    expect(html).toContain("Gin · No prices yet");
    expect(html).not.toMatch(/£\s*\d/);
  });

  it("does not invent a selected drink price for an unpriced stop", () => {
    const html = renderToStaticMarkup(<PlanRoute
      planId="6ab5ca40-836b-4970-9477-d1779fdd31ab"
      startTime="2026-09-30T18:00:00.000Z"
      stops={[base]}
    />);

    expect(html).not.toMatch(/£\s*\d/);
  });

  it("does not show a malformed stored drink claim", () => {
    const html = renderToStaticMarkup(<PlanRoute
      planId="6ab5ca40-836b-4970-9477-d1779fdd31ab"
      startTime="2026-09-30T18:00:00.000Z"
      stops={[{ ...base, selectedDrinkPriceEvidence: {
        category: "beer", pence: 550, serving: null, source: "community", reportedAt: "2026-09-25T12:00:00.000Z",
      } }]}
    />);

    expect(html).not.toMatch(/£\s*\d/);
  });
});

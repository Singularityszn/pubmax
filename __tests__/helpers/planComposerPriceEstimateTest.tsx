import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { planComposerVenueIndexPath } from "@/components/plan/PlanComposer";
import { PLAN_ROUTE_DRAFT_KEY } from "@/lib/planRouteDraft";

type Generated = { stops: Array<{ venueId: string; venueName: string; reason: string }>; [key: string]: unknown };

export function registerPlanComposerPriceEstimateTests({ getFetchMock, generated, mountComposer }: {
  getFetchMock: () => ReturnType<typeof vi.fn<typeof fetch>>;
  generated: Generated;
  mountComposer: () => Promise<void>;
}): void {
describe("restored Plan price estimates", () => {
  it("counts a listed fallback the result already shows on a stop card", async () => {
    localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify({ stops: generated.stops, nightContext: null }));
    getFetchMock().mockImplementation(async (input) => String(input) === planComposerVenueIndexPath("london")
      ? Response.json([{ id: "venue-a", name: "Pub A", borough: "Hackney", lat: 51.55, lng: -0.07, cheapestPrice: 5.8, priceSource: "Pint Prices", fairPint: [580, "https://example.com/menu", "2026-10-02"] }])
      : Response.json([]));
    await mountComposer();
    expect(document.querySelector(".planStops")?.textContent).toContain("£5.80");
    expect(document.querySelector('[data-testid="plan-route-summary"]')?.textContent)
      .toContain("£5.80 for 1 priced stop");
  });

  it.each([
    ["unknown", "unknown"],
    ["present", "present"],
    ["absent", "unknown"],
    ["unknown", "absent"],
    ["absent", "present"],
    ["present", "absent"],
    ["absent", "absent"],
  ])("checks both venues before showing a total for %s and %s", async (first, second) => {
    const restoredStops = generated.stops.map((stop) => ({
      ...stop, priceKind: "estimated", estimatedPintPricePence: 600,
    }));
    localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify({ stops: restoredStops, nightContext: null }));
    let resolvePresence!: (presence: Record<string, string>) => void;
    const presenceResponse = new Promise<Record<string, string>>((resolve) => { resolvePresence = resolve; });
    getFetchMock().mockImplementation(async (input) => {
      if (String(input).includes("scope=public-price-presence")) return Response.json({ presence: await presenceResponse });
      return Response.json([]);
    });

    await mountComposer();
    const summary = () => document.querySelector('[data-testid="plan-route-summary"]')?.textContent;
    expect(summary()).toContain("2 stops");
    expect(summary()).not.toContain("Estimated");
    expect(summary()).not.toContain("£12");
    expect(document.querySelector(".planStops")?.textContent).not.toContain("£6.00");

    await act(async () => {
      resolvePresence({ "venue-a": first, "venue-b": second });
    });
    expect(summary()).not.toContain("Estimated");
    if (first === "absent" && second === "absent") {
      expect(summary()).toContain("£12.00 a head");
      expect(document.querySelector(".planStops")?.textContent).toContain("£6.00");
    } else if (first === "absent" || second === "absent") {
      expect(summary()).toContain("£6.00 for 1 priced stop");
      expect(document.querySelectorAll(".planStops .planStop__price")).toHaveLength(1);
    } else {
      expect(summary()).not.toContain("priced");
    }
  });
});
}

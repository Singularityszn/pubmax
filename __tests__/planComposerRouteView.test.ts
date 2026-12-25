import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  parsePlanRouteDraft,
  pickedPlanStop,
  routeStopsFromGenerated,
  type DraftStop,
} from "@/components/plan/PlanComposer";
import { heldSwapLine, swapDraftStop, swapPriceNote } from "@/lib/planStopSwap";

const wire = (venueId: string, walk: number | null, pence: number | null, withSource = true, routed = true) => ({
  venueId,
  venueName: venueId.toUpperCase(),
  walkingMinutesFromPrevious: walk,
  estimatedPintPricePence: pence,
  priceEvidence: { pence, source: withSource ? { label: "Pub list", url: "https://example.com", observedAt: "2026-10-02" } : null, confidenceState: "fresh" },
  operationalEvidence: {
    transportBasis: routed ? "openrouteservice foot-walking route duration" : "direct-distance at 4.8 km/h plus 5 minutes uncertainty per leg",
  },
});

const stops = (): DraftStop[] => routeStopsFromGenerated([wire("a", null, 560), wire("b", 4, 520), wire("c", 5, 660, false)]);

describe("the generator's timing and price ride on the stop", () => {
  it("keeps the walk, the neighbour it was timed from, and the price with its trust word", () => {
    const [a, b, c] = stops();
    expect(a).not.toHaveProperty("walkingMinutesFromPrevious");
    expect(b).toMatchObject({ walkingMinutesFromPrevious: 4, walkFromVenueId: "a", estimatedPintPricePence: 520, priceKind: "listed" });
    expect(c).toMatchObject({ walkingMinutesFromPrevious: 5, walkFromVenueId: "b", estimatedPintPricePence: 660, priceKind: "estimated" });
  });

  it("prints only a walk that was routed on foot, before and after a reorder", () => {
    const keyless = routeStopsFromGenerated([wire("a", null, 560, true, false), wire("b", 4, 520, true, false), wire("c", 5, 660, true, false)]);
    expect(keyless.map((stop) => stop.walkingMinutesFromPrevious)).toEqual([undefined, undefined, undefined]);
    const [a, b, c] = keyless as [DraftStop, DraftStop, DraftStop];
    const draft = parsePlanRouteDraft(JSON.stringify({ stops: [c, a, b], nightContext: null, routeRevision: null, routeStale: false }));
    expect(draft?.stops.map((stop) => stop.walkingMinutesFromPrevious)).toEqual([undefined, undefined, undefined]);
  });

  it("does not attach another amount's source or give an estimate listed evidence", () => {
    const [mismatched, estimated] = routeStopsFromGenerated([
      { ...wire("a", null, 289), priceEvidence: wire("b", null, 395).priceEvidence },
      { ...wire("b", null, 395), priceKind: "estimated" },
    ]);
    expect(mismatched).toMatchObject({ estimatedPintPricePence: 289, priceKind: "estimated" });
    expect(estimated).toMatchObject({ estimatedPintPricePence: 395, priceKind: "estimated" });
    expect(mismatched).not.toHaveProperty("pintPriceEvidence");
    expect(estimated).not.toHaveProperty("pintPriceEvidence");
  });

  it("refuses another venue's quote without using the old day as a fallback", () => {
    const quoteFromA = {
      venueId: "a", pence: 289, serving: "pint",
      source: { label: "A pub menu", url: "https://example.com/a", observedAt: "2026-10-02" },
    };
    const draft = parsePlanRouteDraft(JSON.stringify({ stops: [{
      venueId: "b", venueName: "B", estimatedPintPricePence: 289,
      priceKind: "listed", pintPriceEvidence: quoteFromA,
      priceObservedAt: "2026-10-02",
      alternatives: [{
        venueId: "c", venueName: "C", estimatedPintPricePence: 289,
        priceKind: "listed", pintPriceEvidence: quoteFromA,
        priceObservedAt: "2026-10-02",
      }],
    }] }));
    const stop = draft!.stops[0]!;
    expect(stop).toMatchObject({ venueId: "b", estimatedPintPricePence: 289, priceKind: "estimated" });
    expect(stop).not.toHaveProperty("pintPriceEvidence");
    const swapped = swapDraftStop(stop);
    expect(swapped).toMatchObject({ venueId: "c", estimatedPintPricePence: 289, priceKind: "estimated" });
    expect(swapped.pintPriceEvidence).toBeUndefined();
  });

  it.each(["2026-09", "2026-02-30", "2026-09-26T12:00:00"])(
    "keeps the recorded publisher but refuses the invalid source-read day %s",
    (observedAt) => {
      const stop = wire("a", null, 289);
      const [parsed] = routeStopsFromGenerated([{
        ...stop,
        priceObservedAt: "2026-10-02",
        priceEvidence: {
          ...stop.priceEvidence,
          source: { label: "Pub list", url: "javascript:alert(1)", observedAt },
        },
      }]);
      expect(parsed?.pintPriceEvidence).toEqual({
        venueId: "a", pence: 289, serving: null,
        source: { label: "Pub list", url: null, observedAt: null },
      });
    },
  );

  it("clears the old pub's walk and price when a stop is swapped or chosen again", () => {
    const [, b] = routeStopsFromGenerated([wire("a", null, 560), { ...wire("b", 4, 520), alternatives: [{ venueId: "z", venueName: "Z" }] }]) as [DraftStop, DraftStop];
    const swapped = swapDraftStop(b);
    expect(swapped.venueId).toBe("z");
    expect(swapped.estimatedPintPricePence).toBeUndefined();
    expect(swapped.walkingMinutesFromPrevious).toBeUndefined();
    const picked = pickedPlanStop(b, { id: "q", name: "Q" });
    expect(picked).toEqual({ key: b.key, venueId: "q", venueName: "Q", alternatives: [] });
  });
});

describe("a swap on a cheap plan", () => {
  const cheap = { priceLed: true };
  const generated = (stop: ReturnType<typeof wire>, alternatives: ReturnType<typeof wire>[]) => (
    routeStopsFromGenerated([{ ...stop, reason: "Close to the heart of the area.", alternatives }])[0]!
  );
  const queensHead = () => generated(wire("queens", null, 520), [wire("devonshire", null, 690), wire("glasshouse", null, 640)]);

  it("takes the cheapest priced pub at or under the stop it replaces", () => {
    const stop = generated(wire("dog", null, 605), [
      wire("crown", null, 675), wire("greyhounds", null, null), wire("glass", null, 600), wire("cheapest", null, 560),
    ]);
    const swapped = swapDraftStop(stop, new Set(), cheap);
    expect(swapped).toMatchObject({ venueId: "cheapest", estimatedPintPricePence: 560 });
    expect(swapPriceNote(stop, swapped)).toBe(", £0.45 less a pint");
    expect(swapDraftStop(stop, new Set(["cheapest"]), cheap).venueId).toBe("glass");
  });

  it("holds a dearer swap until the person confirms it, and says what it costs", () => {
    const stop = queensHead();
    expect(swapDraftStop(stop, new Set(), cheap)).toBe(stop);
    expect(heldSwapLine(stop, new Set(), cheap)).toEqual({
      venueId: "glasshouse",
      line: "No cheaper pub fits nearby. GLASSHOUSE is £6.40, £1.20 more. Swap again to take it.",
    });
    const confirmed = swapDraftStop(stop, new Set(), { ...cheap, confirmedVenueId: "glasshouse" });
    expect(confirmed).toMatchObject({ venueId: "glasshouse", estimatedPintPricePence: 640 });
    expect(swapPriceNote(stop, confirmed)).toBe(", £1.20 more a pint");
    // A confirmation names one pub. It does not let a different, dearer pub through.
    expect(swapDraftStop(stop, new Set(), { ...cheap, confirmedVenueId: "devonshire" })).toBe(stop);
  });

  it("compares a chosen drink only with the same drink, and otherwise a pint with a pint", () => {
    const drink = (category: "wine" | "soft-drink", pence: number) => ({
      category, pence, serving: null, source: "community", reportedAt: "2026-11-01T00:00:00.000Z",
    } as const);
    const wineStop = { ...generated(wire("queens", null, 600), [wire("bell", null, 650)]), selectedDrinkPriceEvidence: drink("wine", 900) };
    expect(swapDraftStop(wineStop, new Set(), cheap)).toBe(wineStop);
    expect(heldSwapLine(wineStop, new Set(), cheap)?.line)
      .toBe("No cheaper pub fits nearby. BELL is £6.50, £0.50 more. Swap again to take it.");
    const confirmed = swapDraftStop(wineStop, new Set(), { ...cheap, confirmedVenueId: "bell" });
    expect(swapPriceNote(wineStop, confirmed)).toBe(", £0.50 more");

    const pintStop = generated(wire("queens", null, 600), [wire("crown", null, 750)]);
    pintStop.alternatives[0]!.selectedDrinkPriceEvidence = drink("soft-drink", 250);
    expect(swapDraftStop(pintStop, new Set(), cheap)).toBe(pintStop);
    const taken = swapDraftStop(pintStop);
    expect(swapPriceNote(pintStop, taken)).toBe(", £1.50 more");

    const wineAlt = { ...generated(wire("queens", null, 600), [wire("rose", null, 700)]), selectedDrinkPriceEvidence: drink("wine", 900) };
    wineAlt.alternatives[0]!.selectedDrinkPriceEvidence = drink("wine", 800);
    const cheaperWine = swapDraftStop(wineAlt, new Set(), cheap);
    expect(cheaperWine.venueId).toBe("rose");
    expect(swapPriceNote(wineAlt, cheaperWine)).toBe(", £1.00 less a drink");

    const winePintless = { ...generated(wire("queens", null, null), [wire("oak", null, 500)]), selectedDrinkPriceEvidence: drink("wine", 900) };
    expect(heldSwapLine(winePintless, new Set(), cheap)?.line)
      .toBe("No cheaper pub fits nearby. OAK has no price to compare yet. Swap again to take it.");
    expect(swapPriceNote(winePintless, swapDraftStop(winePintless))).toBe("");
  });
});

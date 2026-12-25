import { describe, expect, it } from "vitest";

import { planVenueOptions, searchPlanVenueOptions } from "@/lib/planVenueOptions";

describe("planVenueOptions", () => {
  it("keeps the locality that tells same-borough branches apart", () => {
    const whitehall = { id: "whitehall", name: "Red Lion", borough: "Westminster", locality: "Whitehall" };
    const stJames = { id: "st-james", name: "Red Lion", borough: "Westminster", locality: "St James's" };
    expect(planVenueOptions([whitehall, stJames])).toEqual([whitehall, stJames]);
  });

  it("carries the index's listed pint figure with its provenance", () => {
    const observedAt = new Date(Date.now() - 86_400_000).toISOString();
    expect(
      planVenueOptions([{
        id: "castle", name: "The Rochester Castle", kind: "pub", cheapestPrice: 2.43, lat: 51.56, lng: -0.08, borough: "Hackney",
        fairPint: [243, "https://www.pint-prices.com/pub/the-rochester-castle", observedAt],
        priceSource: "Pint Prices", priceObservedAt: observedAt.slice(0, 10),
      }]),
    ).toEqual([{
      id: "castle", name: "The Rochester Castle", hasRecordedPrice: true, lat: 51.56, lng: -0.08, borough: "Hackney",
      listedPint: {
        pence: 243,
        sourceUrl: "https://www.pint-prices.com/pub/the-rochester-castle",
        sourceLabel: "Pint Prices",
        observedAt,
      },
    }]);
  });

  it("carries no listed pint for a half, even with a source", () => {
    const [option] = planVenueOptions([{ id: "half", name: "Half Arms", borough: "Camden", lat: 51.54, lng: -0.14, cheapestPrice: 3.1,
      cheapestPint: "Half of Guinness", measure: "half", priceSource: "example.co.uk" }]);
    expect(option).toEqual({ id: "half", name: "Half Arms", borough: "Camden", lat: 51.54, lng: -0.14, hasRecordedPrice: true });
  });

  it("carries no listed pint for a figure without exact observation evidence", () => {
    expect(
      planVenueOptions([{ id: "est", name: "Estimate Arms", kind: "pub", cheapestPrice: 4.89 }]),
    ).toEqual([{ id: "est", name: "Estimate Arms", hasRecordedPrice: true }]);
  });

  it("never offers a bar the public cannot walk into (launch plan P0 #1)", () => {
    expect(
      planVenueOptions([
        { id: "venue-p7p18j", name: "The Three Tuns - LSE Student Union", kind: "pub" },
        { id: "club", name: "Fulham Constitutional Club" },
        { id: "lamb", name: "The Lamb", kind: "pub" },
      ]),
    ).toEqual([{ id: "lamb", name: "The Lamb" }]);
  });
});

it("keeps an exact pub name above closer partial matches after a stop is picked", () => {
  const near = { id: "near", name: "The Drayton Court", lat: 51.5, lng: -0.3 };
  const court = { id: "court", name: "The Court", lat: 51.523, lng: -0.137 };
  const stop = { id: "stop", name: "Previous stop", lat: 51.5, lng: -0.31 };
  expect(searchPlanVenueOptions([near, court], "Court", new Set(), stop)).toEqual([court, near]);
});

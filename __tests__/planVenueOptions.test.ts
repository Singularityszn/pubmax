import { describe, expect, it } from "vitest";

import { planVenueOptions, searchPlanVenueOptions } from "@/lib/planVenueOptions";
import { VENUE_KINDS } from "@/lib/venues";

describe("planVenueOptions", () => {
  it("keeps the locality that tells same-borough branches apart", () => {
    const whitehall = { id: "whitehall", name: "Red Lion", borough: "Westminster", locality: "Whitehall" };
    const stJames = { id: "st-james", name: "Red Lion", borough: "Westminster", locality: "St James's" };
    expect(planVenueOptions([whitehall, stJames])).toEqual([whitehall, stJames]);
  });

  it("reads revisioned slim payloads", () => {
    expect(
      planVenueOptions({
        revision: "deploy-1",
        rows: [
          { id: "pub", name: "Wrapped Arms", kind: "pub" },
          { id: "lion", name: "Red Lion", lat: 51.5, lng: -0.1, cheapestPrice: 5.5, borough: "Westminster", zone: 1, kind: "pub" },
        ],
      }),
    ).toEqual([
      { id: "pub", name: "Wrapped Arms" },
      { id: "lion", name: "Red Lion", borough: "Westminster", lat: 51.5, lng: -0.1, zone: 1, hasRecordedPrice: true },
    ]);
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

  it.each([
    {
      city: "London",
      row: { id: "venue-ru7vbr", name: "The Argyll Arms", borough: "Westminster", lat: 51.51506, lng: -0.14126, zone: 1, cheapestPrice: 7.25,
        cheapestPint: "ADNAMS BEST BITTER", measure: "pint", priceSource: "nicholsonspubs.co.uk", priceObservedAt: "2026-12-05" },
      pence: 725,
    },
    {
      city: "Manchester",
      row: { id: "venue-mcr-oxp989", name: "March Hare", borough: "Manchester", lat: 53.3829, lng: -2.18562, cheapestPrice: 5.05,
        cheapestPint: "DOOM BAR", measure: "pint", priceSource: "vintageinn.co.uk", priceObservedAt: "2026-12-05",
        estimate: { priceGbp: 5.9, basis: "nearest_region:SK", sampleSize: 50, computedAt: "2026-12-06T18:11:07.000Z" } },
      pence: 505,
    },
  ])("carries the listed pint the map prints for a $city pub with no Pint Prices tuple", ({ row, pence }) => {
    const [option] = planVenueOptions({ rows: [row] });
    expect(option?.listedPint).toEqual({ pence, sourceUrl: null, sourceLabel: row.priceSource, observedAt: "2026-12-05" });
    expect(option?.estimate).toBeUndefined();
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

  it.each([true, false, undefined])("preserves recorded-price availability %s for manually chosen stops", (hasRecordedPrice) => {
    const [option] = planVenueOptions([{ id: "kings-head", name: "The Kings Head", zone: 5, cheapestPrice: null, hasRecordedPrice }]);
    expect(option?.hasRecordedPrice).toBe(hasRecordedPrice);
  });

  it.each([null, undefined, "5.50", NaN, Infinity, 0, -1])("does not treat %s as a recorded price", (cheapestPrice) => {
    expect(planVenueOptions([{ id: "pub", name: "Test Arms", cheapestPrice }]))
      .toEqual([{ id: "pub", name: "Test Arms" }]);
  });

  it.each([
    { lat: 51.5 },
    { lat: "51.5", lng: -0.1 },
    { lat: NaN, lng: -0.1 },
    { lat: 91, lng: -0.1 },
    { lat: 51.5, lng: -181 },
  ])("omits an unusable coordinate pair: %j", (coordinates) => {
    expect(planVenueOptions([{ id: "pub", name: "Recorded Arms", ...coordinates }]))
      .toEqual([{ id: "pub", name: "Recorded Arms" }]);
  });

  it("keeps legacy and explicit pubs while excluding other venue kinds", () => {
    expect(
      planVenueOptions([
        { id: "legacy", name: "Legacy Arms", address: "1 High Street" },
        { id: "pub", name: "Explicit Pub", kind: "pub" },
        { id: "bar", name: "Cocktail Bar", kind: "bar" },
        { id: "food", name: "Doner Shop", kind: "food" },
      ]),
    ).toEqual([
      { id: "legacy", name: "Legacy Arms", address: "1 High Street" },
      { id: "pub", name: "Explicit Pub" },
    ]);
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

  it("drops malformed rows and unknown kinds", () => {
    expect(
      planVenueOptions([
        null,
        { id: "", name: "Missing id" },
        { id: "missing-name" },
        { id: "future", name: "Future Venue", kind: "cinema" },
      ]),
    ).toEqual([]);
  });

  it("drops every kind the widened vocabulary added, without a list of its own", () => {
    expect(
      planVenueOptions(
        VENUE_KINDS.filter((kind) => kind !== "pub").map((kind) => ({
          id: kind,
          name: `A ${kind}`,
          kind,
        })),
      ),
    ).toEqual([]);
    expect(planVenueOptions([{ id: "cafe", name: "Desk & Bean", kind: "cafe" }])).toEqual([]);
  });
});

it("keeps an exact pub name above closer partial matches after a stop is picked", () => {
  const near = { id: "near", name: "The Drayton Court", lat: 51.5, lng: -0.3 };
  const court = { id: "court", name: "The Court", lat: 51.523, lng: -0.137 };
  const stop = { id: "stop", name: "Previous stop", lat: 51.5, lng: -0.31 };
  expect(searchPlanVenueOptions([near, court], "Court", new Set(), stop)).toEqual([court, near]);
});

import { describe, expect, it } from "vitest";

import { mapListBaseStatus, mapPriceAreas, withinReachOfCentre } from "@/lib/mapPriceAreas";

const at = (item: { lng: number; lat: number }): [number, number] => [item.lng, item.lat];

describe("the areas beside a zoomed-out map", () => {
  it("joins cells of one town, ranks by price and keeps far towns with one name apart", () => {
    const pint = (pence: number, priced: number, area: string) => ({ pence, priced, area });
    expect(mapPriceAreas([
      { lat: 52.95, lng: -1.15, count: 9, pint: pint(300, 4, "Nottingham") },
      { lat: 51.58, lng: -2.99, count: 9, pint: pint(250, 3, "Newport") },
      { lat: 53.02, lng: -1.2, count: 9, pint: pint(210, 5, "Nottingham") },
      { lat: 50.7, lng: -1.29, count: 9, pint: pint(260, 2, "Newport") },
      { lat: 57, lng: -4, count: 9 },
    ])).toEqual([
      { name: "Nottingham", lat: 53.02, lng: -1.2, pence: 210, priced: 9 },
      { name: "Newport", lat: 51.58, lng: -2.99, pence: 250, priced: 3 },
      { name: "Newport", lat: 50.7, lng: -1.29, pence: 260, priced: 2 },
    ]);
  });

  it("offers London pubs over London and not from the middle of the country", () => {
    const london = [{ lat: 51.51, lng: -0.12 }];
    expect(withinReachOfCentre(london, [-0.3, 51.6], at)).toBe(london);
    expect(withinReachOfCentre(london, [-2.5, 53.4], at)).toEqual([]);
  });

  it("does not ask for zoom when a covered city has no pub that passes the filter", () => {
    const status = (matching: typeof manchester) =>
      mapListBaseStatus("suspended", matching.length, withinReachOfCentre(matching, [-2.24, 53.48], at).length);
    const manchester = [{ lat: 53.48, lng: -2.24 }];
    expect(status([])).toBe("suspended");
    expect(status(manchester)).toBe("suspended");
    expect(status([{ lat: 51.51, lng: -0.12 }])).toBe("zoom_required");
  });
});

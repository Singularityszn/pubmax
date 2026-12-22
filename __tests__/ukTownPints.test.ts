import { describe, expect, it } from "vitest";

import type { UkPlace } from "@/lib/ukPlaceSearch";
import { groupTownPints, type TownAddress } from "@/lib/ukTownPints";

const place = (name: string, lat: number, lng: number): UkPlace =>
  ({ name, search: name.toLowerCase(), lat, lng, context: "", kind: "city" }) as UkPlace;
const addresses = (locality: string, postcode: string, lat: number, lng: number): TownAddress[] =>
  Array.from({ length: 15 }, () => ({ locality, postcode, lat, lng }));
const pint = (id: string, locality: string | null, postcode: string | null, lat: number, lng: number) =>
  ({ id, name: id, address: "", locality, postcode, lat, lng, priceGbp: 4, drink: "Bass", observedOn: "2026-12-01" });

describe("which town a listed pint belongs to", () => {
  it("keeps a neighbour's pub off the town page", () => {
    const towns = groupTownPints(
      [place("Cardiff", 51.483, -3.176), place("Newport", 51.589, -2.988)],
      [
        ...addresses("Cardiff", "CF10 1AA", 51.483, -3.176),
        { locality: "Cardiff", postcode: "CF64 1AA", lat: 51.45, lng: -3.18 },
        ...addresses("Penarth", "CF64 1EF", 51.442, -3.175),
        ...addresses("Newport", "NP20 1AA", 51.589, -2.988),
      ],
      [
        pint("addressed", "Cardiff", "CF10 1AA", 51.48, -3.18),
        pint("unaddressed", null, null, 51.48, -3.17),
        pint("same district", null, "CF10 2BB", 51.48, -3.17),
        pint("penarth by address", "Penarth", "CF64 1EF", 51.45, -3.18),
        pint("penarth by postcode", null, "CF64 1EF", 51.45, -3.18),
        pint("too far out", "Cardiff", "CF15 1AA", 51.55, -3.25),
      ],
    );
    expect(towns.map(({ town, pubs }) => [town.name, pubs.map(({ id }) => id)])).toEqual([
      ["Cardiff", ["addressed", "unaddressed", "same district"]],
    ]);
  });
});

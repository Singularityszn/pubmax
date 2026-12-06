import { describe, expect, it } from "vitest";

import {
  CHEAPEST_NEAR_KM,
  cheapestPintAnswer,
  cheapestPintLead,
  cheapestPintPoints,
  topCheapestPintRows,
  type CheapestPintPack,
  type CheapestPintRow,
} from "@/lib/cheapestPintScope";

const TODAY = "2026-12-06";
const HERE = { lat: 51.5, lng: -0.1 };
// One degree of latitude is about 111 km.
const north = (km: number): [number, number] => [HERE.lat + km / 111.2, HERE.lng];

function row(id: string, priceGbp: number, at?: [number, number], on = "2026-11-01"): CheapestPintRow {
  return { id, name: `The ${id}`, area: "Camden", priceGbp, on, ...(at ? { at } : {}) };
}

function pack(rows: CheapestPintRow[]): CheapestPintPack {
  return { cityId: "london", cityName: "London", rows, noPrices: false };
}

describe("cheapestPintAnswer", () => {
  const rows = [row("far", 2, north(12)), row("nowhere", 2.5), row("close", 3.4, north(0.8)), row("closer", 4.1, north(0.2))];

  it("answers for the whole city when no location is shared", () => {
    expect(cheapestPintAnswer(pack(rows), null, TODAY)).toMatchObject({ scope: "city", golden: false, row: { id: "far" } });
  });

  it("answers for the pints inside the near radius when a location is shared", () => {
    expect(cheapestPintAnswer(pack(rows), HERE, TODAY)).toMatchObject({ scope: "near", row: { id: "close" } });
  });

  it("never calls a pub with no point near", () => {
    const answer = cheapestPintAnswer(pack([row("nowhere", 1), row("close", 3, north(0.8))]), HERE, TODAY);
    expect(answer).toMatchObject({ scope: "near", row: { id: "close" } });
  });

  it("falls back to the city, and says so, when no pint is inside the radius", () => {
    const city = pack([
      row("old", 1, north(0.2), "2025-12-05"),
      row("far", 2, north(CHEAPEST_NEAR_KM + 0.1)),
    ]);
    const answer = cheapestPintAnswer(city, HERE, TODAY);
    expect(answer).toMatchObject({ scope: "city", row: { id: "far" } });
    expect(cheapestPintLead(answer!, "London")).toBe("Cheapest pint in London");
    expect(cheapestPintPoints(city, TODAY).map((point) => point.id)).toEqual(["far"]);
  });

  it("crowns a price dated today only inside its own scope", () => {
    const dated = [row("far", 2, north(12), TODAY), row("close", 3.4, north(0.8)), row("closer", 4.1, north(0.2), TODAY)];
    const near = cheapestPintAnswer(pack(dated), HERE, TODAY);
    expect(near).toMatchObject({ scope: "near", golden: true, row: { id: "closer" } });
    expect(cheapestPintLead(near!, "London")).toBe("Golden Pint · cheapest pint priced today near you");
    expect(cheapestPintAnswer(pack(dated), null, TODAY)).toMatchObject({ scope: "city", golden: true, row: { id: "far" } });
    expect(cheapestPintAnswer(pack(dated), null, "2026-12-07")).toMatchObject({ golden: false, row: { id: "far" } });
  });

  it("answers nothing for a city with no pint", () => {
    expect(cheapestPintAnswer(pack([]), HERE, TODAY)).toBeNull();
  });
});

describe("topCheapestPintRows", () => {
  it("keeps the rows a city answer reads, so the short pack and the full pack agree", () => {
    const rows = [
      row("a", 2, undefined, "2025-12-06"),
      row("b", 3, undefined, "2026-11-01"),
      row("c", 4, undefined, TODAY),
      row("d", 5, undefined, TODAY),
    ];
    expect(topCheapestPintRows(rows).map((kept) => kept.id)).toEqual(["a", "b", "c"]);
    expect(cheapestPintAnswer(pack(topCheapestPintRows(rows)), null, "2026-12-07")?.row.id).toBe("b");
    for (const today of [TODAY, "2026-12-07", "2027-11-02", "2027-12-07"]) {
      expect(cheapestPintAnswer(pack(topCheapestPintRows(rows)), null, today)).toEqual(cheapestPintAnswer(pack(rows), null, today));
    }
  });
});

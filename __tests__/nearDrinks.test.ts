import { describe, expect, it } from "vitest";

import type { Drink } from "@/lib/drinks";
import { haversineKm } from "@/lib/haversine";
import { localBeerCell } from "@/lib/localBeerCell";
import { nearDrinkListsFor, nearDrinkSize, pinnedMenuPint } from "@/lib/nearDrinkMenu";
import { cheapestNearDrinks, findNearDrinks, isNearDrinkPlace, type NearDrinkArea, type NearDrinkPubRow } from "@/lib/nearDrinks";

const pub = (id: string, lat: number, lng: number, prices: NearDrinkPubRow[4] = [[500, "Lager", "Pint", "2026-12-01"]]): NearDrinkPubRow =>
  [id, id, lat, lng, prices];

/** Answers as the server does: each cell lists its pubs and every cell that has any. */
function reader(pubs: readonly NearDrinkPubRow[]) {
  const byCell = Map.groupBy(pubs, ([, , lat, lng]) => localBeerCell({ lat, lng }));
  return async (cell: string): Promise<NearDrinkArea> => ({ cells: [...byCell.keys()], pubs: byCell.get(cell) ?? [] });
}

describe("findNearDrinks", () => {
  it("names the closest pub of all when nothing is in the walk, across area borders", async () => {
    // A fixed sequence, so a failure repeats.
    let seed = 7;
    const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const pubs = Array.from({ length: 60 }, (_, i) => pub(`p${i}`, 50.5 + next() * 8, -9 + next() * 10));
    for (let i = 0; i < 40; i += 1) {
      const at = { lat: 50.5 + next() * 8, lng: -9 + next() * 10 };
      const closest = pubs.map(([id, , lat, lng]) => ({ id, km: haversineKm([at.lng, at.lat], [lng, lat]) })).sort((a, b) => a.km - b.km);
      const found = await findNearDrinks(at, 15, reader(pubs));
      expect(found.slice(0, 3).map(({ id }) => id)).toEqual(closest.slice(0, 3).map(({ id }) => id));
    }
  });

  it("fails when one area could not be read, so a gap never looks like no pubs", async () => {
    const read = reader([pub("far", 53, -2)]);
    const home = localBeerCell({ lat: 52, lng: -2 });
    await expect(findNearDrinks({ lat: 52, lng: -2 }, 15, async (cell) => {
      if (cell !== home) throw new Error("offline");
      return read(cell);
    })).rejects.toThrow("offline");
  });

  it("keeps only what is closer than an area that did not answer", async () => {
    // North 28 km, east 19 km, and further east.
    const pubs = [pub("east", 52.1, -1.72), pub("north", 52.35, -1.99), pub("further", 52.1, -1.4)];
    const answer = (offline: string) => findNearDrinks({ lat: 52.1, lng: -1.99 }, 15, async (cell) => {
      if (cell === offline) throw new Error("offline");
      return reader(pubs)(cell);
    }).then((found) => found.map(({ id }) => id));
    const [east, north, further] = pubs.map(([, , lat, lng]) => localBeerCell({ lat, lng }));
    await expect(answer("none")).resolves.toEqual(["east", "north", "further"]);
    await expect(answer(further!)).resolves.toEqual(["east", "north"]);
    await expect(answer(east!)).rejects.toThrow("offline");
    await expect(answer(north!)).rejects.toThrow("offline");
  });

  it("covers Kent and Donegal, but not Calais", () => {
    const covered = [[51.125, 1.31], [54.65, -8.1], [50.95, 1.86]].map(([lat, lng]) => isNearDrinkPlace({ lat: lat!, lng: lng! }));
    expect(covered).toEqual([true, true, false]);
  });
});

it("never ranks one size against another, or a euro price against a pound price", async () => {
  const found = await findNearDrinks({ lat: 54.1, lng: -6.3 }, 15, reader([
    pub("venue-uk-n1", 54.1, -6.3, [[650, "Merlot", "175 ml", "2026-12-01"], [390, "House red", null, "2026-12-01"]]),
    pub("venue-uk-n2", 54.1, -6.301, [[600, "Shiraz", "175 ml", "2026-12-01"], [550, "Rioja", "125 ml", "2026-12-01"]]),
    pub("venue-ie-n3", 54.1, -6.302, [[500, "Malbec", "175 ml", "2026-12-01"]]),
  ]));
  expect(cheapestNearDrinks(found).map(({ size, rows }) => [size, rows.map(({ price }) => price[1])])).toEqual(expect.arrayContaining([
    ["175 ml", ["Shiraz", "Merlot"]], ["175 ml", ["Malbec"]], ["125 ml", ["Rioja"]], [null, ["House red"]],
  ]));
});

it.each([
  ["Flat white", "coffee", "", ["coffee"]],
  ["Espresso Martini", "coffee", "", []],
  ["Guinness", "beer", "pint", ["pint", "beer-guinness"]],
  ["Guinness", "beer", "half", ["beer-guinness"]],
  ["Rum & Coke", "soft-drink", "", ["soft-drink"]],
  ["Coke Zero", "soft-drink", "330ml", ["soft-drink", "coke"]],
  ["Prosecco", "wine", "125ml", []],
  ["House red (variety not listed)", "wine", "175ml", ["wine"]],
  ["Barbera d'Asti", "wine", "175ml", ["wine"]],
  ["Molina Grande Malbec 13.0% Argentina", "wine", "175ml", ["wine"]],
  ["Moët & Chandon Impérial", "wine", "125ml", []],
  ["Cockburns Ruby Port", "wine", "50ml", []],
  ["Captain Morgan Spiced 0%", "rum", "25ml", ["alcohol-free"]],
] as const)("lists %s (%s, %s) under %j", (name, category, servingSize, lists) => {
  expect(nearDrinkListsFor({ name, category, servingSize }).map((id) => id === "guinness" ? "beer-guinness" : id)).toEqual(lists);
});

it("calls only a stated pint a pint", () => {
  expect(["pint", "568ml", "half", "draught", "bottle", "330 ml", ""].map((text) => nearDrinkSize(text)))
    .toEqual(["Pint", "Pint", "Half", null, "Bottle", "330 ml", null]);
  expect(nearDrinkSize("pint", true)).toBeNull();
});

describe("the pint behind a map pin", () => {
  const line = (name: string, servingSize: string | undefined, category = "beer") => ({
    name, category, servingSize, priceGbp: 5, provenance: { source: "venue-menu", observedAt: "2026-12-01T12:00:00Z" },
  }) as unknown as Drink;
  const pin = { amount: 500, day: "2026-12-01" };
  const bothOrders = (menu: Drink[], name?: string) => {
    const [first, second] = [menu, menu.toReversed()].map((lines) => pinnedMenuPint(lines, { ...pin, name }));
    expect(second).toEqual(first);
    return first;
  };

  it("takes the beer the pin names, never another at the same price on the same day", () => {
    expect(bothOrders([line("Stella", "pint"), line("GUINNESS", "pint")], "Guinness")).toEqual({ name: "GUINNESS", size: "Pint" });
    expect(bothOrders([line("Stella", "pint"), line("Guinness", undefined)], "Guinness")).toEqual({ name: "Guinness", size: null });
    expect(bothOrders([line("Stella", "pint"), line("Guinness", "half")], "Guinness")).toBeNull();
    expect(bothOrders([line("Stella", "pint"), line("Amstel", "pint")], "Guinness")).toBeNull();
  });

  it("names a beer for an unnamed pin only when the menu settles it", () => {
    expect(bothOrders([line("Stella", "pint"), line("Amstel", "pint"), line("Strongbow", "pint")])).toEqual({ name: "Amstel", size: "Pint" });
    expect(bothOrders([line("Strongbow", "pint"), line("Corona", "bottle")])).toBeNull();
    expect(bothOrders([line("Stella", undefined), line("Amstel", undefined)])).toBeNull();
  });
});

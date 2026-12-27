import { describe, expect, it } from "vitest";

import type { CheaperNearbyEvidence } from "@/lib/cheaperNearby";
import {
  localPriceSearch,
  isLocalPintSearch,
  localPintSearchRows,
  mapSearchAnswer,
  searchMovesCamera,
  pintBudgetForControls,
  withPintBudget,
  namedBeerList,
  searchBudgetPence,
  withoutSearchLimit,
  readMapSearchView,
  withoutSearchDrinkWords,
  searchAnswerMode,
} from "@/lib/mapSearchView";
import { initialFilters, type Venue } from "@/lib/venues";

describe("readMapSearchView", () => {
  it("reads a local pint request only for the map's own place or nearby", () => {
    const local = (q: string) => isLocalPintSearch(readMapSearchView(q), "Sheffield");
    for (const q of [
      "under £5", "pints under £5", "cheapest pint in Sheffield", "cheap pints Sheffield under £5",
      "pint under £5 near me", "near me under £5", "pints around Sheffield", "in Sheffield under £5",
    ]) expect(local(q), q).toBe(true);
    for (const q of [
      "near me", "Sheffield", "pints in London", "pints near Soho", "cheapest beer in Leeds under £6",
      "Guinness near me", "wine under £5", "IPA in Sheffield", "The Pint Shop in Sheffield under £5",
    ]) expect(local(q), q).toBe(false);
    expect(isLocalPintSearch(readMapSearchView("cheap pint in Newcastle upon Tyne"), "Newcastle upon Tyne")).toBe(true);
  });

  it("matches a town in the visible addresses after a pan without borrowing nearby prices", () => {
    const here = { pub: { address: "Division Street, Sheffield, S1 4GF", lat: 53.379, lng: -1.477 } };
    const away = { pub: { address: "Sheffield Road, Rotherham, S60", lat: 53.428, lng: -1.36 } };
    const ask = (query: string) => localPintSearchRows(readMapSearchView(query), undefined, [here, away]);
    expect(ask("cheapest pint in Sheffield under £5")).toEqual([here]);
    expect(ask("pints near Sheffield")).toEqual([here]);
    expect(ask("pints near me")).toEqual([here, away]);
    expect(ask("cheapest pint in Cardiff under £5")).toBeNull();
    expect(ask("Guinness in Sheffield under £5")).toBeNull();
    expect(ask("The Pint Shop in Sheffield under £5")).toBeNull();
  });

  it("keeps a street-only address in the town its nearest pubs name", () => {
    const at = (address: string, lat: number, lng: number) => ({ pub: { address, lat, lng } });
    const dublin = [at("Meath Street, Dublin", 53.342, -6.277), at("Thomas Street, Dublin", 53.343, -6.279), at("Francis Street, Dublin", 53.341, -6.274)];
    const street = at("2, Shelbourne Road", 53.3425, -6.276);
    const bray = [at("Main Street, Bray", 53.203, -6.11), at("Quinsborough Road, Bray", 53.204, -6.105), at("Dublin Road, Bray", 53.209, -6.111)];
    const brayStreet = at("Strand Road", 53.2035, -6.108);
    const rows = [...dublin, street, ...bray, brayStreet];
    expect(localPriceSearch(readMapSearchView("Guinness in Dublin"), undefined, rows)?.rows).toEqual([...dublin, street]);
    expect(localPriceSearch(readMapSearchView("Guinness Dublin"), "Dublin", rows)?.rows).toEqual([...dublin, street]);
    expect(localPriceSearch(readMapSearchView("Guinness in Bray"), "Dublin", rows)?.rows).toEqual([...bray, brayStreet]);
    expect(localPriceSearch(readMapSearchView("Guinness Bray"), "Dublin", rows)?.rows).toEqual([...bray, brayStreet]);
    const nextTown = at("1, High Road, Rathmines, D06 X2Y3", 53.3424, -6.2765);
    expect(localPriceSearch(readMapSearchView("Guinness Dublin"), undefined, [...rows, nextTown])?.rows).toEqual([...dublin, street]);
    expect(localPriceSearch(readMapSearchView("Guinness 2"), undefined, rows)).toBeNull();
    expect(localPriceSearch(readMapSearchView("Guinness Dublin Road"), undefined, rows)).toBeNull();
    expect(readMapSearchView("Guinness under 1000 euros").text).not.toContain("€");
    const somerset = [at("38, Leigh Road, Street", 51.125, -2.74), at("High Street, Street, BA16 0EQ", 51.126, -2.741)];
    expect(localPriceSearch(readMapSearchView("Guinness Street"), undefined, somerset)?.rows).toEqual(somerset);
    const glossop = [at("1, Shepley Street, Old Glossop, SK13 7RZ", 53.45, -1.94), at("High Street West, Glossop", 53.443, -1.95)];
    expect(localPriceSearch(readMapSearchView("Guinness Old Glossop"), "Glossop", glossop)?.rows).toEqual([glossop[0]]);
    const hull = [at("Princes Avenue, Hull", 53.75, -0.36)];
    expect(localPriceSearch(readMapSearchView("Guinness Kingston upon Hull"), "Kingston upon Hull", hull)?.beer?.id).toBe("guinness");
  });

  it("matches a named pint to the current town and preserves a euro limit", () => {
    const here = { pub: { address: "Meath Street, Dublin, D08 A2C7", lat: 53.342, lng: -6.277 } };
    const away = { pub: { address: "Dublin Road, Bray", lat: 53.209, lng: -6.111 } };
    const answer = (q: string) => localPriceSearch(readMapSearchView(q), undefined, [here, away]);
    expect(answer("Guinness in Dublin under €7")).toMatchObject({
      rows: [here], beer: { id: "guinness" }, euroLimit: { kind: "under", cents: 700 },
    });
    const named = "Guinness Dublin under €7";
    expect(localPriceSearch(readMapSearchView(named), "Dublin", [here, away], named)).toMatchObject({
      rows: [here], beer: { id: "guinness" }, euroLimit: { without: "Guinness Dublin" },
    });
    expect(answer("Guinness Dublin under €7")).toMatchObject({ rows: [here], beer: { id: "guinness" }, euroLimit: { kind: "under", cents: 700 } });
    expect(answer("Guinness in Dublin under 7 euros")).toMatchObject({ rows: [here], beer: { id: "guinness" }, euroLimit: { kind: "under", cents: 700 } });
    expect(readMapSearchView("Guinness under 7").priceLimit).toEqual({ kind: "under", gbp: 7 });
    expect(answer("Guinness near me")?.rows).toEqual([here, away]);
    expect(answer("cheapest pint up to €6.50")).toMatchObject({ beer: null, euroLimit: { kind: "up to", cents: 650 } });
    expect(answer("Guinness in Bristol under £7")).toBeNull();
    expect(answer("The Guinness Bar in Dublin")).toBeNull();
    expect(answer("Guinness in Soho under £7")).toBeNull();
    expect(pintBudgetForControls({ ...initialFilters, query: "pint under €7" })).toBeNull();
  });

  it("keeps a named beer limit off ordinary regional pint pins", () => {
    const limit = (query: string) => pintBudgetForControls({ ...initialFilters, query }, "base");
    expect(limit("Guinness under £5")).toBeNull();
    expect(limit("Peroni under £5")).toBeNull();
    for (const query of ["Guinness under £4", "lager", "ale", "cider"]) {
      expect(pintBudgetForControls({ ...initialFilters, query, maxPrice: 5 }, "base")).toBe(5);
    }
    expect(limit("pints under £5")).toBe(4.99);
  });

  it("reads a pint question with no drink, and one about a place", () => {
    expect(readMapSearchView("cheapest pint")).toMatchObject({ nameText: "", drink: "beer", beer: null, anyPint: true });
    expect(readMapSearchView("Cheapest pint in Soho under £6")).toMatchObject({ nameText: "soho", drink: "beer", anyPint: true, priceLimit: { kind: "under", gbp: 6 } });
    expect(readMapSearchView("the cheapest guinness in soho")).toMatchObject({ nameText: "soho", beer: { id: "guinness" }, anyPint: false });
    expect(readMapSearchView("cheapest wine near camden")).toMatchObject({ nameText: "camden", drink: "wine", anyPint: false });
    expect(readMapSearchView("cheap pint camden").area?.name).toBe("Camden");
    expect(readMapSearchView("the cheapest beer in london")).toMatchObject({ nameText: "", anyPint: true, area: null, priceCity: "london" });
    expect(readMapSearchView("cheapest pint in Soho").priceCity).toBe("london");
    expect(readMapSearchView("under £5 in London")).toMatchObject({ priceCity: "london", nameText: "", anyPint: true });
    expect(readMapSearchView("under £5 in Soho")).toMatchObject({ priceCity: "london", nameText: "soho", area: readMapSearchView("cheapest pint in Soho").area });
    expect(readMapSearchView("in Soho").priceCity).toBeUndefined();
    expect(readMapSearchView("cheapest pint").priceCity).toBeUndefined();
    // No guess at a place the map does not hold.
    for (const query of ["cheapest pint near me", "cheapest pint in vauxhall"]) {
      expect(readMapSearchView(query)).toMatchObject({ nameText: expect.stringContaining("cheapest"), area: null });
    }
    expect(["The Pint Shop", "a"].map((query) => readMapSearchView(query).anyPint)).toEqual([false, false]);
  });

  it.each([
    ["Guinness in Soho", "guinness", "soho"],
    ["The Guinness in Soho", "guinness", "soho"],
    ["Guinness Soho", "guinness", "soho"],
    ["Neck Oil in Soho", "neck-oil", "soho"],
    ["Stella near Soho", "stella-artois", "soho"],
    ["Camden Hells near Shoreditch", "camden-hells", "shoreditch"],
  ])("prices the requested beer in the area for %s", (query, id, place) => {
    const view = readMapSearchView(query);
    expect(view).toMatchObject({ nameText: place, drink: "beer", beer: { id }, anyPint: false });
    expect(view.area?.slug).toContain(place);
    expect(searchAnswerMode(view)).toBe("beer");
  });

  it("lets a price control show and replace the current search limit", () => {
    for (const name of ["Guinness", "cheapest pint"]) {
      const search = { ...initialFilters, query: `${name} in Soho under £6` };
      expect(pintBudgetForControls(search)).toBe(5.99);
      expect(withPintBudget(search, 5.99)).toEqual(search);
      expect(pintBudgetForControls({ ...search, maxPrice: 5 })).toBe(5);
      const raised = withPintBudget(search, 7);
      expect(raised).toMatchObject({ query: `${name} in Soho`, maxPrice: 7 });
      expect(pintBudgetForControls(raised)).toBe(7);
      expect(withPintBudget(search, null).query).toBe(`${name} in Soho`);
      const ten = { ...search, query: `${name} in Soho up to £10` };
      expect(withPintBudget(ten, 10)).toBe(ten);
      expect(withPintBudget(ten, null)).toMatchObject({ query: `${name} in Soho`, maxPrice: initialFilters.maxPrice });
    }
    const wine = { ...initialFilters, query: "wine under £6" };
    expect(withPintBudget(wine, 7).query).toBe(wine.query);
  });

  it("never answers a style with the price of a different pint", () => {
    const cider = readMapSearchView("cheapest cider in Soho under £5");
    expect(cider).toMatchObject({ style: "cider", nameText: "soho", beer: null, anyPint: false });
    expect(searchAnswerMode(cider)).toBe("none");
    expect(searchMovesCamera(cider)).toBe(true);
    expect(searchMovesCamera(readMapSearchView("IPA under £6"))).toBe(false);
    expect(pintBudgetForControls({ ...initialFilters, query: "cider under £5" })).toBeNull();
    const lager = { ...initialFilters, query: "lager in Soho under £6" };
    expect(pintBudgetForControls(lager)).toBeNull();
    expect(withPintBudget(lager, 7)).toMatchObject({ query: "lager in Soho", maxPrice: 7 });
    expect(searchAnswerMode(readMapSearchView("The Ale House"))).toBe("name");
    expect(searchAnswerMode(readMapSearchView("lager"))).toBe("none");
  });

  it("reads a beer after an article when the question also names a price", () => {
    expect(readMapSearchView("the Guinness under £6")).toMatchObject({
      beer: { id: "guinness" }, nameText: "", priceLimit: { kind: "under", gbp: 6 },
    });
  });

  it("removes only the beer when its name also contains the area", () => {
    expect(withoutSearchDrinkWords("Camden Hells in Camden")).toBe("Camden");
    expect(withoutSearchDrinkWords("Camden Hells Camden up to £7")).toBe("Camden up to £7");
  });

  it("leaves pub names and area names alone", () => {
    for (const query of ["The Harp", "The Corona", "The Stella", "Camden", "Soho"]) {
      expect(readMapSearchView(query)).toMatchObject({ nameText: query.toLowerCase(), beer: null, area: null });
    }
  });
});

function pub(id: string): Venue {
  return { id, name: `The ${id}`, kind: "pub" } as Venue;
}

function priced(prices: Record<string, number>) {
  return (venue: Venue): CheaperNearbyEvidence | null => {
    const priceGbp = prices[venue.id];
    return priceGbp === undefined ? null : { priceGbp, source: "drinker report" };
  };
}

function answerMode(query: string) {
  return searchAnswerMode(readMapSearchView(query));
}

it("carries a typed limit into the budget picker and removes only that limit on a new choice", () => {
  const query = "Camden Hells in Camden up to £7";
  expect(searchBudgetPence(readMapSearchView(query).priceLimit, null)).toBe(700);
  expect(searchBudgetPence(readMapSearchView("Guinness under £6").priceLimit, null)).toBe(599);
  expect(searchBudgetPence(readMapSearchView(query).priceLimit, 550)).toBe(550);
  expect(withoutSearchLimit(query)).toBe("Camden Hells in Camden");
  expect(withoutSearchLimit("UNDER £6  Neck Oil")).toBe("Neck Oil");
  expect(withoutSearchLimit("The Seven Stars")).toBe("The Seven Stars");
});

it("keeps the comparison list inside the beer search area and price limit", () => {
  const camden = readMapSearchView("Camden Hells in Camden").area!.centre;
  const pubs = ["local", "limit", "missing", "far"].map((id) => ({
    ...pub(id), latitude: camden.lat, longitude: camden.lng + (id === "far" ? 0.2 : 0),
  }));
  const prices = new Map([["local", { priceGbp: 6.5 }], ["limit", { priceGbp: 7 }], ["far", { priceGbp: 6.2 }]]);
  const listed = (query: string) => namedBeerList(pubs, query, prices).map(({ id }) => id);
  expect(listed("Camden Hells in Camden")).toEqual(["local", "limit", "missing"]);
  expect(listed("Camden Hells in Camden under £7")).toEqual(["local"]);
  expect(listed("Camden Hells in Camden up to £7")).toEqual(["local", "limit"]);
  expect(namedBeerList(pubs, "Camden Hells", prices)).toBe(pubs);
});

describe("mapSearchAnswer priceRows", () => {
  const pubs = [pub("five"), pub("four"), pub("cheap"), pub("unpriced"), pub("dear")];
  const prices = priced({ five: 5, four: 4.9, cheap: 3.8, dear: 6.2 });

  it("keeps a students' union out of public price results without hiding its name", () => {
    const club = { ...pub("union"), name: "The Three Tuns - LSE Student Union" };
    const places = [club, pub("public")];
    const evidence = priced({ union: 2, public: 4 });
    for (const query of ["under £5", "guinness"]) {
      const result = mapSearchAnswer(places, answerMode(query), evidence);
      expect(result.priceRows?.map(row => row.venue.id)).toEqual(["public"]);
      expect(result.matchIds?.has(club.id)).toBe(false);
    }
    expect(mapSearchAnswer([club], "name", evidence).matches).toEqual([club]);
  });

  it("lists pubs strictly under the cap, cheapest first, each with its evidence", () => {
    const rows = mapSearchAnswer(pubs, answerMode("under £5"), prices).priceRows;
    expect(rows?.map((row) => row.venue.id)).toEqual(["cheap", "four"]);
    expect(rows?.[0]?.evidence).toEqual({ priceGbp: 3.8, source: "drinker report" });
  });

  it("lists the cheapest priced pubs for a drink word with no cap", () => {
    const rows = mapSearchAnswer(pubs, answerMode("guinness"), prices, 3).priceRows;
    expect(rows?.map((row) => row.venue.id)).toEqual(["cheap", "four", "five"]);
  });

  it("answers nothing for a name search or a drink nobody has priced", () => {
    expect(mapSearchAnswer(pubs, answerMode("the harp"), prices).priceRows).toBeNull();
    expect(mapSearchAnswer(pubs, answerMode("wine"), priced({})).priceRows).toBeNull();
  });

  it("includes the exact price for a maximum and excludes it for a strict limit", () => {
    for (const phrase of ["up to £5", "max £5", "£5 or less"]) {
      const view = readMapSearchView(`Guinness in Soho ${phrase}`);
      expect(view).toMatchObject({ beer: { id: "guinness" }, nameText: "soho", priceLimit: { kind: "up to", gbp: 5 } });
      const answer = mapSearchAnswer(pubs, searchAnswerMode(view), prices);
      expect(answer.priceRows?.map(({ venue }) => venue.id)).toEqual(["cheap", "four", "five"]);
    }
    const strict = mapSearchAnswer(pubs, answerMode("Guinness in Soho less than £5"), prices);
    expect(strict.priceRows?.map(({ venue }) => venue.id)).toEqual(["cheap", "four"]);
  });
});

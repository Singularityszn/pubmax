import { describe, expect, it } from "vitest";

import type { CheaperNearbyEvidence } from "@/lib/cheaperNearby";
import {
  mapSearchAnswer,
  readMapSearchView,
  searchAnswerMode,
  searchMovesCamera,
  withoutSearchDrinkWords,
} from "@/lib/mapSearchView";
import type { Venue } from "@/lib/venues";

describe("readMapSearchView", () => {
  it("borrows the drink a drink word names and keeps nothing to match a name on", () => {
    expect(readMapSearchView("Guinness")).toMatchObject({ text: "guinness", nameText: "", drink: "beer", underGbp: null });
    expect(readMapSearchView("a glass of wine")).toMatchObject({ nameText: "", drink: "wine" });
    for (const word of ["stout", "ale", "bitter", "ipa", "cider", "lager"]) {
      expect(readMapSearchView(word).drink).toBe("beer");
    }
  });

  it("knows the one beer a query names, and never takes a place or a pub for one", () => {
    const beer = (query: string) => readMapSearchView(query).beer?.id ?? null;
    expect(["Guinness", "a pint of guinness", "peroni under £6", "Neck Oil", "Foster’s"].map(beer)).toEqual(["guinness", "guinness", "peroni", "neck-oil", "fosters"]);
    expect(["camden", "guinness soho", "stout", "the harp"].map(beer)).toEqual([null, null, null, null]);
    expect(readMapSearchView("neck oil")).toMatchObject({ nameText: "", drink: "beer" });
  });

  it("reads a pint question with no drink, and one about a place", () => {
    expect(readMapSearchView("cheapest pint")).toMatchObject({ nameText: "", drink: "beer", beer: null, anyPint: true });
    expect(readMapSearchView("Cheapest pint in Soho under £6")).toMatchObject({ nameText: "soho", drink: "beer", anyPint: true, underGbp: 6 });
    expect(readMapSearchView("the cheapest guinness in soho")).toMatchObject({ nameText: "soho", beer: { id: "guinness" }, anyPint: false });
    expect(readMapSearchView("cheapest wine near camden")).toMatchObject({ nameText: "camden", drink: "wine", anyPint: false });
    expect(readMapSearchView("cheap pint camden").area?.name).toBe("Camden");
    expect(readMapSearchView("the cheapest beer in london")).toMatchObject({ nameText: "", anyPint: true, area: null });
    // No guess at a place the map does not hold, and no pint price for cider.
    for (const query of ["cheapest pint near me", "cheapest pint in vauxhall", "cheapest cider in soho"]) {
      expect(readMapSearchView(query)).toMatchObject({ nameText: expect.stringContaining("cheapest"), area: null });
    }
    expect(["The Pint Shop", "a"].map((query) => readMapSearchView(query).anyPint)).toEqual([false, false]);
  });

  it("reads a question the same with the mark a phone or a person ends it with", () => {
    for (const query of ["guinness in soho?", "cheapest pint in Soho?!", "under £5.", "The Harp. "]) {
      expect(readMapSearchView(query)).toEqual(readMapSearchView(query.replace(/[?!. ]+$/, "")));
    }
    expect(readMapSearchView("cheapest guinness?")).toMatchObject({ nameText: "", beer: { id: "guinness" } });
  });

  it("reads under £N as a cap and takes it out of the name text", () => {
    expect(readMapSearchView("guinness under £5")).toMatchObject({ nameText: "", drink: "beer", underGbp: 5 });
    expect(readMapSearchView("under 4.50")).toMatchObject({ nameText: "", drink: null, underGbp: 4.5 });
    expect(readMapSearchView("camden under £6")).toMatchObject({ nameText: "camden", underGbp: 6 });
  });

  it("matches a name on the words that are not a drink, and keeps the whole text too", () => {
    expect(readMapSearchView("wine soho")).toMatchObject({ text: "wine soho", nameText: "soho", drink: "wine" });
    expect(readMapSearchView("The Ale House")).toMatchObject({ text: "the ale house", nameText: "the house", drink: "beer" });
  });

  it("finds no drink inside a longer word and no cap without a figure", () => {
    expect(readMapSearchView("Paleface").drink).toBeNull();
    expect(readMapSearchView("Wineries").drink).toBeNull();
    expect(readMapSearchView("under the bridge")).toMatchObject({ nameText: "under the bridge", underGbp: null });
    expect(readMapSearchView("under £0").underGbp).toBeNull();
  });
});

describe("searchMovesCamera", () => {
  it("frames a place or a price answer, never a bare drink, which matches the whole city", () => {
    expect(["the harp", "camden under £4", "under £5"].map((query) => searchMovesCamera(readMapSearchView(query)))).toEqual([true, true, true]);
    expect(["wine", "a pint of guinness"].map((query) => searchMovesCamera(readMapSearchView(query)))).toEqual([false, false]);
  });
});

describe("withoutSearchDrinkWords", () => {
  it("drops the drink words and keeps the rest of the query as typed", () => {
    expect(withoutSearchDrinkWords("Guinness under £5")).toBe("under £5");
    expect(withoutSearchDrinkWords("Neck Oil under £7")).toBe("under £7");
    expect(withoutSearchDrinkWords("wine Soho")).toBe("Soho");
    expect(withoutSearchDrinkWords("The Harp")).toBe("The Harp");
    expect(["cheapest pint", "cheapest Guinness in Soho"].map(withoutSearchDrinkWords)).toEqual(["", "Soho"]);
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

describe("mapSearchAnswer priceRows", () => {
  const pubs = [pub("five"), pub("four"), pub("cheap"), pub("unpriced"), pub("dear")];
  const prices = priced({ five: 5, four: 4.9, cheap: 3.8, dear: 6.2 });

  it("lists pubs strictly under the cap, cheapest first, each with its evidence", () => {
    const rows = mapSearchAnswer(pubs, answerMode("under £5"), prices).priceRows;
    expect(rows?.map((row) => row.venue.id)).toEqual(["cheap", "four"]);
    expect(rows?.[0]?.evidence).toEqual({ priceGbp: 3.8, source: "drinker report" });
  });

  it("lists the cheapest priced pubs for a drink word with no cap", () => {
    const rows = mapSearchAnswer(pubs, answerMode("guinness"), prices, 3).priceRows;
    expect(rows?.map((row) => row.venue.id)).toEqual(["cheap", "four", "five"]);
  });

  it("lights only the pubs with a price for the beer named, and dims none when no pub has one", () => {
    expect([...(mapSearchAnswer(pubs, answerMode("guinness"), priced({ four: 4.9 })).matchIds ?? [])]).toEqual(["four"]);
    expect(mapSearchAnswer(pubs, answerMode("guinness"), priced({})).matchIds?.size).toBe(pubs.length);
  });

  it("answers nothing for a name search or a drink nobody has priced", () => {
    expect(mapSearchAnswer(pubs, answerMode("the harp"), prices).priceRows).toBeNull();
    expect(mapSearchAnswer(pubs, answerMode("wine"), priced({})).priceRows).toBeNull();
  });

  it("answers a cap beside a place among the pubs that place keeps", () => {
    expect(mapSearchAnswer(pubs, answerMode("camden under £5"), prices).priceRows?.map((row) => row.venue.id)).toEqual(["cheap", "four"]);
    expect(mapSearchAnswer(pubs, answerMode("wine soho"), prices).priceRows).toBeNull();
    expect(mapSearchAnswer(pubs, answerMode("cheapest pint in soho"), prices, 1).priceRows?.map((row) => row.venue.id)).toEqual(["cheap"]);
  });

  it("says so when nothing is under the cap", () => {
    expect(mapSearchAnswer(pubs, answerMode("under £2"), prices).priceRows).toEqual([]);
  });
});

describe("mapSearchAnswer matchIds", () => {
  const pubs = [pub("five"), pub("four"), pub("unpriced")];
  const prices = priced({ five: 5, four: 4.9 });

  it("is null with no query, so no pin is dimmed", () => {
    expect(mapSearchAnswer(pubs, answerMode("  "), prices).matchIds).toBeNull();
  });

  it("keeps every matching pub when there is no cap", () => {
    expect(mapSearchAnswer(pubs, answerMode("wine"), prices).matchIds).toEqual(new Set(["five", "four", "unpriced"]));
  });

  it("keeps only pubs with a price strictly under the cap", () => {
    expect(mapSearchAnswer(pubs, answerMode("under £5"), prices).matchIds).toEqual(new Set(["four"]));
  });
});

describe("mapSearchAnswer matches", () => {
  const harp = pub("harp");
  const prices = priced({ harp: 4 });

  it("drops a pub the name finds but the cap rejects, so nothing opens it", () => {
    expect(mapSearchAnswer([harp], answerMode("the harp under £2"), prices).matches).toEqual([]);
    expect(mapSearchAnswer([harp], answerMode("the harp under £5"), prices).matches).toEqual([harp]);
  });

  it("keeps the matches as they are with no cap", () => {
    const matches = [harp, pub("unpriced")];
    expect(mapSearchAnswer(matches, answerMode("the harp"), prices).matches).toBe(matches);
  });
});

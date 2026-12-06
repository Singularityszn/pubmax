import { describe, expect, it } from "vitest";

import type { CheaperNearbyEvidence } from "@/lib/cheaperNearby";
import {
  readMapSearchView,
  searchMovesCamera,
  searchPriceResults,
  searchViewMatchIds,
  searchViewMatches,
  withoutSearchDrinkWords,
} from "@/lib/mapSearchView";
import type { Venue } from "@/lib/venues";

describe("readMapSearchView", () => {
  it("borrows the drink a drink word names and keeps nothing to match a name on", () => {
    expect(readMapSearchView("Guinness")).toEqual({ text: "guinness", nameText: "", drink: "beer", underGbp: null });
    expect(readMapSearchView("a glass of wine")).toMatchObject({ nameText: "", drink: "wine" });
    for (const word of ["stout", "ale", "bitter", "ipa", "cider", "lager"]) {
      expect(readMapSearchView(word).drink).toBe("beer");
    }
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
    expect(withoutSearchDrinkWords("wine Soho")).toBe("Soho");
    expect(withoutSearchDrinkWords("The Harp")).toBe("The Harp");
  });
});

function pub(id: string): Venue {
  return { id, name: `The ${id}`, kind: "pub" } as Venue;
}

function priced(prices: Record<string, number>) {
  return (venue: Venue): CheaperNearbyEvidence | null => {
    const priceGbp = prices[venue.id];
    return priceGbp === undefined ? null : { priceGbp, source: "drinker report", dated: "logged 2 days ago" };
  };
}

describe("searchPriceResults", () => {
  const pubs = [pub("five"), pub("four"), pub("cheap"), pub("unpriced"), pub("dear")];
  const prices = priced({ five: 5, four: 4.9, cheap: 3.8, dear: 6.2 });

  it("lists pubs strictly under the cap, cheapest first, each with its dated evidence", () => {
    const rows = searchPriceResults(pubs, readMapSearchView("under £5"), prices);
    expect(rows?.map((row) => row.venue.id)).toEqual(["cheap", "four"]);
    expect(rows?.[0]?.evidence).toEqual({ priceGbp: 3.8, source: "drinker report", dated: "logged 2 days ago" });
  });

  it("lists the cheapest priced pubs for a drink word with no cap", () => {
    const rows = searchPriceResults(pubs, readMapSearchView("guinness"), prices, 3);
    expect(rows?.map((row) => row.venue.id)).toEqual(["cheap", "four", "five"]);
  });

  it("answers nothing for a name search or a drink nobody has priced", () => {
    expect(searchPriceResults(pubs, readMapSearchView("the harp"), prices)).toBeNull();
    expect(searchPriceResults(pubs, readMapSearchView("wine"), priced({}))).toBeNull();
  });

  it("answers a cap beside a place among the pubs that place keeps", () => {
    expect(searchPriceResults(pubs, readMapSearchView("camden under £5"), prices)?.map((row) => row.venue.id)).toEqual(["cheap", "four"]);
    expect(searchPriceResults(pubs, readMapSearchView("wine soho"), prices)).toBeNull();
  });

  it("says so when nothing is under the cap", () => {
    expect(searchPriceResults(pubs, readMapSearchView("under £2"), prices)).toEqual([]);
  });
});

describe("searchViewMatchIds", () => {
  const pubs = [pub("five"), pub("four"), pub("unpriced")];
  const prices = priced({ five: 5, four: 4.9 });

  it("is null with no query, so no pin is dimmed", () => {
    expect(searchViewMatchIds(pubs, readMapSearchView("  "), prices)).toBeNull();
  });

  it("keeps every matching pub when there is no cap", () => {
    expect(searchViewMatchIds(pubs, readMapSearchView("wine"), prices)).toEqual(new Set(["five", "four", "unpriced"]));
  });

  it("keeps only pubs with a dated price strictly under the cap", () => {
    expect(searchViewMatchIds(pubs, readMapSearchView("under £5"), prices)).toEqual(new Set(["four"]));
  });
});

describe("searchViewMatches", () => {
  const harp = pub("harp");
  const prices = priced({ harp: 4 });

  it("drops a pub the name finds but the cap rejects, so nothing opens it", () => {
    expect(searchViewMatches([harp], readMapSearchView("the harp under £2"), prices)).toEqual([]);
    expect(searchViewMatches([harp], readMapSearchView("the harp under £5"), prices)).toEqual([harp]);
  });

  it("keeps the matches as they are with no cap", () => {
    const matches = [harp, pub("unpriced")];
    expect(searchViewMatches(matches, readMapSearchView("the harp"), prices)).toBe(matches);
  });
});

import { describe, expect, it } from "vitest";

import type { CheaperNearbyEvidence } from "@/lib/cheaperNearby";
import {
  mapSearchAnswer,
  readMapSearchView,
  searchAnswerMode,
} from "@/lib/mapSearchView";
import type { Venue } from "@/lib/venues";

describe("readMapSearchView", () => {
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

  it("answers nothing for a name search or a drink nobody has priced", () => {
    expect(mapSearchAnswer(pubs, answerMode("the harp"), prices).priceRows).toBeNull();
    expect(mapSearchAnswer(pubs, answerMode("wine"), priced({})).priceRows).toBeNull();
  });
});

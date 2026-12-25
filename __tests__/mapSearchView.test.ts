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

  it("reads a named beer with an area, without asking for cheapest", () => {
    const beerInSoho = (query: string, id: string) => {
      expect(readMapSearchView(query)).toMatchObject({
        nameText: "soho",
        drink: "beer",
        beer: { id },
        anyPint: false,
        area: { name: "Piccadilly & Soho" },
      });
    };
    beerInSoho("Guinness in Soho", "guinness");
    beerInSoho("Guinness Soho", "guinness");
    beerInSoho("the Guinness in Soho", "guinness");
    beerInSoho("Neck Oil in Soho", "neck-oil");
    beerInSoho("stella soho", "stella-artois");
    expect(readMapSearchView("Camden Hells near Shoreditch")).toMatchObject({
      nameText: "shoreditch",
      beer: { id: "camden-hells" },
      area: { name: "Shoreditch" },
    });
    expect(readMapSearchView("Guinness in Soho under £6")).toMatchObject({
      beer: { id: "guinness" },
      area: { name: "Piccadilly & Soho" },
      underGbp: 6,
    });
    expect(searchAnswerMode(readMapSearchView("Guinness in Soho"))).toBe("beer");
  });

  it("reads natural price wording as the same strict cap", () => {
    expect(readMapSearchView("Guinness less than £6")).toMatchObject({ nameText: "", beer: { id: "guinness" }, underGbp: 6 });
    expect(readMapSearchView("Guinness up to £6")).toMatchObject({ beer: { id: "guinness" }, underGbp: 6 });
    expect(readMapSearchView("Guinness max £6")).toMatchObject({ beer: { id: "guinness" }, underGbp: 6 });
    expect(readMapSearchView("Camden Hells near Shoreditch under £5")).toMatchObject({
      beer: { id: "camden-hells" },
      area: { name: "Shoreditch" },
      underGbp: 5,
    });
  });

  it("keeps pub-name, area-only, wine and cider searches as they are", () => {
    expect(readMapSearchView("The Harp")).toMatchObject({ nameText: "the harp", drink: null, beer: null, area: null });
    expect(readMapSearchView("Soho")).toMatchObject({ nameText: "soho", drink: null, beer: null, area: null });
    expect(readMapSearchView("camden")).toMatchObject({ nameText: "camden", drink: null, beer: null, area: null });
    expect(readMapSearchView("wine soho")).toMatchObject({ nameText: "soho", drink: "wine", beer: null, area: null });
    expect(readMapSearchView("camden under £6")).toMatchObject({ nameText: "camden", underGbp: 6, area: null });
    expect(readMapSearchView("under £5")).toMatchObject({ nameText: "", underGbp: 5 });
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

  it("prices a named beer in an area from that beer's evidence", () => {
    const guinness = priced({ cheap: 4.2, dear: 6.2 });
    expect(answerMode("Guinness in Soho")).toBe("beer");
    expect(mapSearchAnswer(pubs, answerMode("Guinness in Soho"), guinness).priceRows?.map((row) => row.evidence.priceGbp)).toEqual([4.2, 6.2]);
    expect(mapSearchAnswer(pubs, answerMode("Guinness in Soho under £6"), guinness).priceRows?.map((row) => row.venue.id)).toEqual(["cheap"]);
  });
});

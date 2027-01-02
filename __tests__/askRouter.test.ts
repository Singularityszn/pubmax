import { QUALIFIED_PRICE_REQUESTS } from "./fixtures/askPriceSubjects";
import { priceMapMetadataRequests } from "./fixtures/askMapCommands";
import { describe, expect, it } from "vitest";

import { refineRoutedAskQuery, routeAskDeterministically, unsupportedPriceComparison } from "@/lib/ask/router";
import { parseConciergeIntent } from "@/lib/concierge/intent";

describe("routeAskDeterministically", () => {
  it.each(["Find cheap quiet Guinness pints in Soho", "Where can I get a pint of Guinness under £5 near Soho?"])(
    "uses pub discovery for a named pint in an area: %s", (query) => {
      expect(routeAskDeterministically(query).map((call) => call.name)).toEqual(["search_venues"]);
    },
  );

  it.each(["Cheapest Negroni near Soho", "Cheapest burger near Soho", "Cheapest wine near Soho"].flatMap(priceMapMetadataRequests))(
    "keeps unsupported comparisons refused beside map price metadata: %s", (query) => {
      expect(unsupportedPriceComparison(query)).not.toBeNull();
      expect(routeAskDeterministically(query)).toEqual([]);
    },
  );

  it.each([
    { request: "Quiet-ish near Bank, 4 of us.", name: "search_venues", args: { limit: 4 }, queryContext: true },
    { request: "Find three quiet pubs in Soho for four people under £7 a pint.", name: "search_venues", args: { limit: 3 }, queryContext: true },
    { request: "Plan a quiet romantic crawl in Soho for four people under £7 a pint.", name: "propose_plan", args: {}, queryContext: true },
    { request: "How much is a pint at The Lamb?", name: "venue_prices", args: { venueName: "The Lamb" }, queryContext: true },
    { request: "What are the opening hours at The Lamb?", name: "search_venues", args: {}, queryContext: true },
    { request: "What's on in Soho tonight?", name: "whats_on", args: {}, queryContext: true },
    { request: "History of Mr. Fogg's", name: "venue_heritage", args: {}, queryContext: true },
    { request: "Show The Lamb on the map", name: "propose_map_action", args: { venueName: "Lamb on map" }, queryContext: false },
    { request: "Directions to Mr. Fogg's from London Bridge.", name: "journey", args: { from: "London Bridge", to: "Mr. Fogg's" }, queryContext: false },
    { request: "Is the Tube running tonight?", name: "city_status", args: {}, queryContext: false },
    { request: "Weather in London", name: "city_status", args: {}, queryContext: false },
    { request: "Cheapest pint in Camden", name: "cheapest_pint_near", args: { area: "Camden" }, queryContext: false },
    { request: "Cheapest wine at The Lamb", name: "venue_drinks", args: { venueName: "The Lamb", drinkCategory: "wine" }, queryContext: false },
    { request: "Drink prices in Camden", name: "search_venues", args: { limit: 4 }, queryContext: true },
    { request: "How much is a burger at The Lamb?", name: "venue_drinks", args: { venueName: "The Lamb" }, queryContext: false },
    { request: "What's the buzz in Soho", name: "area_buzz", args: { area: "Soho" }, queryContext: false },
    { request: "The Angel · Soho. Where can we walk for coffee near Soho?", name: "find_desk", args: { area: "Soho", kindFilter: "cafe" }, queryContext: false },
    { request: "Somewhere to work with wifi in Angel", name: "find_desk", args: { area: "Angel" }, queryContext: false },
    { request: "Where can we get coffee near Soho?", name: "find_desk", args: { area: "Soho", kindFilter: "cafe" }, queryContext: false },
    { request: "Find a café in Angel", name: "find_desk", args: { area: "Angel", kindFilter: "cafe" }, queryContext: false },
    { request: "Where can we get a flat white near me?", name: "find_desk", args: { kindFilter: "cafe" }, queryContext: false },
    { request: "How much is a coffee at The Lamb?", name: "venue_drinks", args: { venueName: "The Lamb", drinkCategory: "coffee" }, queryContext: false },
    { request: "Pubs for espresso martinis in Soho", name: "search_venues", args: { limit: 4 }, queryContext: true },
    { request: "What is on right now in Soho tonight", name: "tonight_now", args: { area: "Soho" }, queryContext: false },
    { request: "It's rammed in The Lamb", name: "report_occupancy", args: { venueName: "Lamb", level: "It's rammed in The Lamb" }, queryContext: false },
  ])("keeps semantic routing and raw context for $request", ({ request, name, args, queryContext }) => {
    const evidence = "Show the source and date for any price you use.";
    for (const query of [request, `${evidence} ${request}`, `${request} and ${evidence}`, `${request} and Show the map.`, `${evidence} Include the map. ${request} and ${evidence}`]) {
      expect(routeAskDeterministically(query)).toEqual([
        { name, args: { ...args, ...(queryContext ? { query } : {}) } },
      ]);
    }
  });

  it.each([
    "Show the source and date for any price you use. How much is a pint at The Lamb?",
    "Show sources for any price you use and show the date for every price you quote. How much is a pint at The Lamb?",
    "How much is a pint at The Lamb? Show sources for any price you use and show the date for every price you quote.",
    "How much is a pint at The Lamb? Please include sources and dates for every price you quote.",
    "How much is a pint at The Lamb and please include sources and dates for every price you quote",
  ])("keeps the named pint subject beside evidence instructions: %s", (query) => {
    expect(unsupportedPriceComparison(query)).toBeNull();
    expect(routeAskDeterministically(query)).toEqual([
      { name: "venue_prices", args: { venueName: "The Lamb", query } },
    ]);
  });

  it.each([
    ["Show the source and date for any price you use. Recommend pubs with burger prices in Soho.", "UNSUPPORTED_FOOD_PRICE_COMPARISON"],
    ["Show the source and date for any price you use. Suggest pubs with wine prices in Soho.", "UNSUPPORTED_DRINK_PRICE_COMPARISON"],
    ["Show sources for any price you use and show the date for every price you quote and show wine prices in Soho.", "UNSUPPORTED_DRINK_PRICE_COMPARISON"],
    ["Show sources for any price you use and show the date for every price you quote. Find pubs with burger prices in Soho.", "UNSUPPORTED_FOOD_PRICE_COMPARISON"],
    ["Find pubs with burger prices in Soho. Show sources for any price you use and show the date for every price you quote.", "UNSUPPORTED_FOOD_PRICE_COMPARISON"],
    ["Show wine prices in Soho and show sources for any price you use and show the date for every price you quote.", "UNSUPPORTED_DRINK_PRICE_COMPARISON"],
    ["Show the source and date for any price you use. Sort me a night with burger prices in Soho.", "UNSUPPORTED_FOOD_PRICE_COMPARISON"],
    ["Find three pubs in Soho. Show the source and date for any burger price you use.", "UNSUPPORTED_FOOD_PRICE_COMPARISON"],
    ["Find three pubs in Soho. Show the source and date for any wine price you use.", "UNSUPPORTED_DRINK_PRICE_COMPARISON"],
    ["Find three pubs in Soho. Show the source and date for any price you use and show wine prices.", "UNSUPPORTED_DRINK_PRICE_COMPARISON"],
    ["Show the source and date for any price you use. Find pubs with burger prices in Soho.", "UNSUPPORTED_FOOD_PRICE_COMPARISON"],
    ["Find pubs with burger prices in Soho and please include sources and dates for every price you quote", "UNSUPPORTED_FOOD_PRICE_COMPARISON"],
    ["Please include sources and dates for every price you quote. How much is wine in Soho?", "UNSUPPORTED_DRINK_PRICE_COMPARISON"],
    ["Find three pubs in Soho and please include sources and dates for every price you quote and show wine prices", "UNSUPPORTED_DRINK_PRICE_COMPARISON"],
  ])("retains the item guard beside price-evidence wording: %s", (query, code) => {
    expect(unsupportedPriceComparison(query)?.code).toBe(code);
    expect(routeAskDeterministically(query)).toEqual([]);
  });
  it.each([
    ["Find me two quiet pubs in Soho", 2],
    ["Show me 6 pubs in Soho on the map", 6],
    ["Find me three good places in Soho for six people", 3],
    ["Find pubs in Soho for two people", 4],
    ["A couple of quiet pubs in Soho, please.", 2],
    ["Show me a couple of places in Soho", 2],
    ["Give me a couple quiet pubs in Soho", 2],
    ["A couple more pubs in Soho", 2],
    ["A couple of more quiet places in Soho", 2],
    ["Find pubs in Soho for a couple of people", 4],
    ["Find five pubs in Soho for a couple of people", 5],
    ["Five dog friendly pubs in Soho", 5],
    ["Three beer garden pubs in Camden", 3],
    ["Two pints in three pubs in Soho", 3],
    ["Five pubs with a garden and a quiz in Soho", 5],
    ["A quiet pub in Soho for a couple", 4],
  ])("keeps the requested choices separate from the group size: %s", (query, limit) => {
    expect(routeAskDeterministically(String(query))).toEqual([
      { name: "search_venues", args: { query, limit } },
    ]);
  });

  it.each(QUALIFIED_PRICE_REQUESTS)("retains the priced subject across qualifiers: $subject", ({ queries, code }) => {
    for (const query of queries) {
      expect.soft(unsupportedPriceComparison(query)?.code, query).toBe(code);
      expect.soft(routeAskDeterministically(query), query).toEqual([]);
    }
  });
});

describe("routeAskDeterministically: Pub Pal V0.1 concierge tools", () => {
  it.each([
    "How much is wine at The Eagle?",
    "Wine price at The Eagle",
    "What does wine cost at The Eagle?",
    "Wine prices at The Eagle",
    "Prices for wine at The Eagle",
    "Wine costs at The Eagle",
    "Costs of wine at The Eagle",
    "What are the wine prices at The Eagle?",
  ])("routes the named category-price ask %s to recorded drinks", (query) => {
    expect(routeAskDeterministically(query)).toEqual([
      { name: "venue_drinks", args: { venueName: "The Eagle", drinkCategory: "wine" } },
    ]);
  });

  it.each([
    "How much is a burger in Camden?",
    "How much is a pint and food at The Lamb?",
    "How much is a pint with food at The Lamb?",
    "Burger costs in Camden",
    "Costs for burgers in Camden",
  ])("refuses an unsupported item-price question without comparison words: %s", (query) => {
    expect(unsupportedPriceComparison(query)).not.toBeNull();
    expect(routeAskDeterministically(query)).toEqual([]);
  });

  it.each([
    "How much is a pint at The Lamb?",
    "What is the price at The Lamb?",
    "What's the price at The Lamb?",
    "Can you tell me the price at The Lamb?",
    "Prices at The Lamb",
    "Pint prices at The Lamb",
    "Pint costs at The Lamb",
  ])("preserves existing unspecified pub and pint price asks: %s", (query) => {
    expect(unsupportedPriceComparison(query)).toBeNull();
    expect(routeAskDeterministically(query).map((call) => call.name)).toEqual(["venue_prices"]);
  });

  it.each([
    "Cheapest vegan food in Camden",
    "Cheapest wine in Soho",
    "Cheapest cocktails near Camden",
    "Cheapest vegan curry in Camden",
    "Cheapest Coke in Camden",
    "Cheapest sparkling water in Camden",
    "Cheapest pub lunch in Camden",
    "Plan a night with cheap burgers and a lively route",
    "Plan a night with cheap Coke and a lively route",
    "Plan a night with cheap wine and a lively route",
    "Plan a night with cheap pints and cocktails in Soho",
    "Find cheap quiet pub lunches in Soho",
    "Find cheap quiet Guinness bottles in Soho",
    "Plan a night with cheap food and a lively route",
    "Plan me 3 cheap pubs in Soho for four people with wine",
    "Somewhere cheap near Elephant and Castle and wine",
  ])("does not substitute pint tools for %s", (query) => {
    expect(unsupportedPriceComparison(query)).not.toBeNull();
    expect(routeAskDeterministically(query)).toEqual([]);
  });

  it.each([
    ["Cheapest pint in Camden", "Camden"],
    ["Cheapest pint in Camden tonight", "Camden"],
    ["Where is the cheapest pint in Enfield?", "Enfield"],
    ["Where’s the cheapest pint in Camden?", "Camden"],
    ["Where are the cheapest pints in Camden?", "Camden"],
    ["Where can we find the cheapest pints in Camden?", "Camden"],
    ["Where can I get a cheap pint in Camden?", "Camden"],
    ["Where is the cheapest pint in Barking and Dagenham?", "Barking and Dagenham"],
    ["Cheapest pint in Kensington and Chelsea", "Kensington and Chelsea"],
    ["Where are the cheapest pints in Hammersmith & Fulham?", "Hammersmith and Fulham"],
  ])("keeps the area on a cheapest-pint question: %s", (query, area) => {
    expect(routeAskDeterministically(query)).toEqual([{ name: "cheapest_pint_near", args: { area } }]);
  });

  it.each([
    ["somewhere quiet", ["quiet"], undefined],
    ["cheap", [], 6],
    ["somewhere cheap", [], 6],
    ["cheap and quiet", ["quiet"], 6],
  ] as const)("preserves discovery constraints when borrowing an area: %s", async (request, mood, maxPintPrice) => {
    const evidence = "Show the source and date for any price you use";
    for (const prior of ["pubs in Camden", `pubs in Camden and ${evidence}`]) {
      for (const query of [request, `${request}.`, `${request} and ${evidence}`, `${evidence}. ${request}`, `${evidence}. ${request} and ${evidence}. Include the map`]) {
        const refined = refineRoutedAskQuery(query, prior);
        expect(refined).toContain(query);
        expect(unsupportedPriceComparison(refined)).toBeNull();
        expect(routeAskDeterministically(refined)).toEqual([{ name: "search_venues", args: { query: refined, limit: 4 } }]);
        expect(parseConciergeIntent(refined)).toEqual({ area: "Camden", mood, maxPintPrice, groupSize: 2 });
      }
    }
  });

  it.each([
    ["quiet and cheap", "UNSUPPORTED_PRICE_COMPARISON"],
    ["cheap burgers", "UNSUPPORTED_FOOD_PRICE_COMPARISON"],
    ["cheap wine", "UNSUPPORTED_DRINK_PRICE_COMPARISON"],
  ])("preserves the existing price guard across area refinement: %s", (request, code) => {
    const evidence = "Show the source and date for any price you use";
    for (const query of [request, `${request} and ${evidence}`, `${evidence}. ${request} and ${evidence}`]) {
      const refined = refineRoutedAskQuery(query, "pubs in Camden");
      expect(refined).toContain(query);
      expect(unsupportedPriceComparison(refined)?.code).toBe(code);
      expect(routeAskDeterministically(refined)).toEqual([]);
    }
  });

  it.each(["Pint at The Lamb in the same area under £6.50", "Same area but cheapest wine under £6.50", "Pubs in Camden in the same area under £6.50"])("keeps a new named subject or place: %s", (query) => {
    expect(refineRoutedAskQuery(query, "Find four pubs in Soho")).toBe(query);
  });

  it("leaves an at-this-pub price ask with venue_prices", () => {
    for (const query of [
      "cheapest pint at The Lamb",
      "what's the cheapest pint at The Lamb",
    ]) {
      const calls = routeAskDeterministically(query);
      expect(calls.some((c) => c.name === "cheapest_pint_near")).toBe(false);
      expect(calls.some((c) => c.name === "venue_prices")).toBe(true);
    }
  });

  it("does not hand an area word to venue_drinks as a pub", () => {
    const calls = routeAskDeterministically("drink prices in Camden");
    expect(calls.some((c) => c.name === "venue_drinks")).toBe(false);
    expect(calls[0]?.name).toBe("search_venues");
  });

  it("does not answer a dearest ask with the cheapest list", () => {
    const calls = routeAskDeterministically("dearest pint in Soho");
    expect(calls.some((c) => c.name === "cheapest_pint_near")).toBe(false);
    expect(calls.some((c) => c.name === "venue_prices")).toBe(true);
  });
});

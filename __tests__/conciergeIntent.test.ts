import { describe, expect, it } from "vitest";

import { parseConciergeIntent } from "@/lib/concierge/intent";
import { extractExplicitBudget } from "@/lib/concierge/intentPolicy";
import { palRecall } from "@/lib/palRecall";

import { GROUP_MAP_REQUESTS } from "./fixtures/askMapCommands";

describe("group constraints beside map commands", () => {
  it.each(GROUP_MAP_REQUESTS)("keeps the explicit group: %s", (query) => {
    const intent = parseConciergeIntent(query);
    expect(intent).toMatchObject({ groupSize: 8, area: "Soho" });
  });
});

describe("parseConciergeIntent", () => {
  it.each(["near Bank", "around Bank", "close to Bank", "in Bank", "at Bank", "at Bank tube station"])(
    "recognises a supported place as a discovery constraint: %s", (place) => {
      const intent = parseConciergeIntent(`Pubs ${place}`);
      expect(intent).toEqual({ area: "Bank", mood: [], groupSize: 2 });
    },
  );

  it.each([
    "Quiet-ish near Bank, 4 of us. Show the source and date for any price you use.",
    "Show the source and date for any price you use. Quiet-ish near Bank, 4 of us.",
    "Quiet-ish near Bank, 4 of us. Show sources for any price you use and include the date. Include the map.",
  ])("keeps mood-only discovery preferences: %s", (query) => {
    expect(parseConciergeIntent(query)).toEqual({ mood: ["quiet"], groupSize: 4, area: "Bank" });
  });

  it.each([
    "Find three quiet pubs in Soho for tonight. Show the source and date for any price you use.",
    "Show the source and date for any price you use. Find three quiet pubs in Soho for tonight.",
    "Show the source and date for any price you use. Recommend three quiet pubs in Soho.",
    "Show the source and date for any price you use. Suggest three quiet pubs in Soho.",
    "Find three quiet pubs in Soho. Show sources for any price you use and show the date for every price you quote.",
    "Show sources for any price you use and please show the date for every price you quote. Recommend three quiet pubs in Soho.",
    "Show the source and date for any price you use. Sort me a quiet night in Soho.",
    "Find three quiet pubs in Soho and please include sources and dates for every price you quote",
    "Find three quiet pubs in Soho. Show the source and date for any price you use tonight.",
  ])("keeps the requested quiet mood when evidence dates are requested: %s", (query) => {
    const intent = parseConciergeIntent(query);
    expect(intent).toEqual({ mood: ["quiet"], groupSize: 2, area: "Soho" });
    expect(intent.maxPintPrice).toBeUndefined();
  });

  it.each([
    "Find three quiet pubs in Soho for four people under £7 a pint. Show the source and date for any price you use.",
    "Show the source and date for any price you use. Plan a quiet crawl in Soho for four people under £7 a pint.",
    "Show the source and date for any price you use. Recommend three quiet pubs in Soho for four people under £7 a pint.",
    "Show the source and date for any price you use. Suggest three quiet pubs in Soho for four people under £7 a pint.",
    "Show the source and date for any price you use. Sort me a quiet night in Soho for four people under £7 a pint.",
    "Show sources for any price you use and show the date for every price you quote. Sort me a quiet night in Soho for four people under £7 a pint.",
    "Find three quiet pubs in Soho for four people under £7 a pint. Show sources for any price you use and show the date for every price you quote.",
    "Plan a quiet crawl in Soho for four people under £7 a pint and please include sources and dates for every price you quote",
  ])("keeps area, group and budget beside presentation clauses: %s", (query) => {
    const intent = parseConciergeIntent(query);
    expect(intent).toEqual({ mood: ["quiet"], groupSize: 4, area: "Soho", maxPintPrice: 7 });
  });

  it.each([
    "Find three quiet date-night pubs in Soho. Show the source and date for any price you use.",
    "Show the source and date for any price you use. Plan a quiet romantic crawl in Soho.",
    "Show sources for any price you use and show the date for every price you quote. Find three quiet date-night pubs in Soho.",
    "Plan a quiet romantic crawl in Soho. Show sources for any price you use and show the date for every price you quote.",
  ])("retains a real romantic preference beside evidence dates: %s", (query) => {
    const intent = parseConciergeIntent(query);
    expect(intent).toEqual({ mood: ["quiet", "date"], groupSize: 2, area: "Soho" });
  });

  it.each([
    "Show me 5 pubs in Soho that match my interest in gin and beer. Use only your venue records and explain why each matches. Do not save any new memories.",
    "Find three pubs in Soho that match my preferences",
    "A pub in Soho to match my budget",
    "Which pub in Soho is the best match for my taste?",
    "Pubs in Soho that match on price",
    "Find something in Soho that matches tonight's vibe",
    "A perfect match for a first date in Soho",
    "Find five pubs in Soho that are a good match for my interest in gin and beer",
    "Pubs in Soho under 10 euros",
    "Pubs with a darts board in Soho",
    "Let me see what matches my budget in Soho",
    "Show something in Soho to match my budget",
    "Can you show a few options to match my vibe in Soho",
  ])("does not turn preference matching into a sports request: %s", (query) => {
    const intent = parseConciergeIntent(query);
    expect(intent.mood).not.toContain("sports");
    expect(intent.area).toBe("Soho");
  });

  it.each([
    "A pub in Soho to watch the match",
    "Where can I watch a football match in Soho?",
    "Sports pubs in Soho",
    "A pub showing the match in Soho",
    "Find three pubs in Soho to watch tonight's match",
    "Find three pubs in Soho to watch tonight’s match",
    "Where is the match on tonight in Soho?",
    "Pub showing the Arsenal match in Soho",
    "Watch the England match near Bank",
    "Big match in Soho tonight",
    "Pub to catch the match in Camden",
    "Where can I see the match?",
    "The match is on, need a pub",
    "A pub for matchday in Soho",
    "A pub for footy near Bank",
    "Cricket pubs in Soho",
    "Six Nations in Soho",
    "A pub in Soho to watch Arsenal's match",
    "A pub in Soho to watch next week's match",
    "Which pubs are showing the darts in Soho?",
    "Pub showing the Euros in Soho",
    "Showing the Grand Prix tonight in Soho",
    "Any pubs showing the tennis in Soho?",
    "A pub for the snooker in Soho",
    "A pub for F1 in Soho",
    "A pub for the Ashes in Soho",
    "Which pubs are showing the Arsenal game?",
    "Pubs showing the golf in Soho",
    "Pubs showing the Super Bowl",
    "Pubs showing the racing",
    "Pubs showing the Grand National",
    "A pub to watch tomorrow's fixture in Soho",
    "A pub for Euro 2028 in Soho",
    "A pub in Soho to watch a match on TV",
    "Watch a match with friends in Soho",
    "Somewhere in Soho to see a game with mates",
    "A pub in Soho to watch the match for the atmosphere",
  ])("keeps explicit sports requests: %s", (query) => {
    const intent = parseConciergeIntent(query);
    expect(intent.mood).toContain("sports");
  });

  it("turns ordinary coordination language into a structured intent without a key", () => {
    const intent = parseConciergeIntent("Quiet-ish near Bank, 4 of us, not pricey");

    expect(intent).toEqual({ mood: ["quiet"], groupSize: 4, area: "Bank", maxPintPrice: 6 });
  });

  it("does not mistake a pint-price budget for the crew size", () => {
    const intent = parseConciergeIntent("Quiet near Bank under £7");

    expect(intent).toEqual({
      mood: ["quiet"],
      groupSize: 2,
      area: "Bank",
      maxPintPrice: 7,
    });
  });

  it("reads a sports request with an area and a group", () => {
    expect(parseConciergeIntent("Sports near Waterloo for 8")).toEqual({ mood: ["sports"], groupSize: 8, area: "Waterloo" });
  });

  it("stops the area at a time word, so a crawl tonight still has an area", () => {
    const intent = parseConciergeIntent("Plan me a 3 pub crawl in Shoreditch tonight");

    expect(intent.area).toBe("Shoreditch");
  });

  it("reads a known area after at, or a request that is only the area", () => {
    expect(parseConciergeIntent("Can you plan a crawl at Shoreditch?")).toMatchObject({ area: "Shoreditch" });
    expect(parseConciergeIntent("shoreditch")).toMatchObject({ area: "Shoreditch" });
  });

  it.each([
    "Can you plan a Shoreditch crawl?",
    "plan me a shoreditch pub crawl tonight",
    "Best Shoreditch pubs for 4",
    "Plan a Shoreditch pub-crawl",
    "Start at the Angel pub, then a crawl in Shoreditch",
  ])("reads a known area named just before a night out in %j", (text) => {
    const intent = parseConciergeIntent(text);

    expect(intent.area).toBe("Shoreditch");
  });

  it.each([
    "Plan a crawl for Victoria's birthday",
    "a crawl along the Victoria line",
  ])("does not read an area named without a preposition in %j", (text) => {
    const intent = parseConciergeIntent(text);

    expect(intent.area).toBeUndefined();
  });

  it.each([
    ["Plan a crawl in Victoria Park", "Victoria Park"],
    ["pubs in Camden Passage", "Camden Passage"],
  ])("keeps a longer place name that starts with a known area in %j", (text, area) => {
    const intent = parseConciergeIntent(text);

    expect(intent.area).toBe(area);
  });

  it.each([
    ["crawl in victoria park tonight", "Victoria"],
    ["Plan a crawl in Victoria Park tonight", "Victoria"],
    ["pubs in camden passage", "Camden"],
    ["pubs in Camden Passage", "Camden"],
  ])("does not read %j as the known area it starts with", (text, knownArea) => {
    const intent = parseConciergeIntent(text);

    expect(intent.area).not.toBe(knownArea);
  });

  it.each([
    ["Plan a pub crawl in Shoreditch London tonight", "Shoreditch"],
    ["Plan a crawl in Soho I want cheap pints", "Soho"],
  ])("reads a known area followed by a capitalised word in %j", (text, area) => {
    const intent = parseConciergeIntent(text);

    expect(intent.area).toBe(area);
  });

  it("reads the first known area named, not the longest", () => {
    const intent = parseConciergeIntent("Crawl in Camden, finishing near King's Cross");

    expect(intent.area).toBe("Camden");
  });

  it("recalls the area an earlier line named", () => {
    expect(palRecall(["Quiet pub in Camden for four", "cheaper"], "anything in Camden with a garden")?.line)
      .toBe("You asked about Camden earlier.");
  });
});

describe("extractExplicitBudget needs money, not just a cap word (LIB-D4)", () => {
  it.each([
    "pubs under 10 minutes walk",
    "crawl up to 8 of us",
    "max 4 pubs in Camden",
    "for 6 people, max 3 hours",
    "below 2 stops",
    "under 2 km from Bank",
    "max 5 mates",
    "under £10 mins away",
  ])("reads no budget from %j", (text) => {
    expect(extractExplicitBudget(text)).toBeUndefined();
  });

  it.each([
    ["Quiet near Bank under £7", 7],
    ["Lively garden in Soho, max £5", 5],
    ["Pints in Soho up to £6.50", 6.5],
    ["Garden in Soho for 6 under £7", 7],
    ["somewhere under 7 quid", 7],
    ["below 6 pounds a pint", 6],
    ["max 6 a pint in Camden", 6],
    ["up to 6.50 per pint", 6.5],
    ["£6 or less please", 6],
    ["£6 max", 6],
    ["6 quid max", 6],
    ["4 of us, under £7, max 3 pubs", 7],
  ])("reads the budget in %j", (text, expected) => {
    expect(extractExplicitBudget(text)).toBe(expected);
  });

  it("keeps a group of eight out of the pint budget in the parsed intent", () => {
    const intent = parseConciergeIntent("Crawl in Camden up to 8 of us");
    expect(intent.maxPintPrice).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";

import { parseConciergeIntent } from "@/lib/concierge/intent";
import { extractExplicitBudget } from "@/lib/concierge/intentPolicy";

describe("parseConciergeIntent", () => {
  it("does not mistake a pint-price budget for the crew size", () => {
    const intent = parseConciergeIntent("Quiet near Bank under £7");

    expect(intent).toEqual({
      mood: ["quiet"],
      groupSize: 2,
      area: "Bank",
      maxPintPrice: 7,
    });
  });

  it("stops the area at a time word, so a crawl tonight still has an area", () => {
    const intent = parseConciergeIntent("Plan me a 3 pub crawl in Shoreditch tonight");

    expect(intent.area).toBe("Shoreditch");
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
});

describe("extractExplicitBudget needs money, not just a cap word (LIB-D4)", () => {
  it.each([
    "pubs under 10 minutes walk",
    "crawl up to 8 of us",
    "max 4 pubs in Camden",
    "for 6 people, max 3 hours",
    "below 2 stops",
    "under 2 km from Bank",
    "max 5 friends",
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
});

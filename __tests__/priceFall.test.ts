import { describe, expect, it } from "vitest";

import { cheaperNowLine, priceFallFor } from "@/lib/priceFall";
import type { SummaryDrop } from "@/lib/venues";

const HOUR_MS = 60 * 60 * 1000;
const NOW = Date.parse("2026-12-13T20:00:00.000Z");
const VENUE_ID = "venue-1vle947";

const hoursAgo = (hours: number) => new Date(NOW - hours * HOUR_MS).toISOString();

function drop(priceGbp: number, ageHours: number, authorityKey: string | undefined, overrides: Partial<SummaryDrop> = {}): SummaryDrop {
  return { drink: "Guinness", priceGbp, passedDownNote: "", provenance: "contributor", createdAt: hoursAgo(ageHours), authorityKey, ...overrides };
}

/** Two drinkers who agree: the pin's lane gives this figure authority. */
function backed(priceGbp: number, ageHours: number, overrides: Partial<SummaryDrop> = {}): SummaryDrop[] {
  return [
    drop(priceGbp, ageHours + 1, `${priceGbp}-${ageHours}-a`, overrides),
    drop(priceGbp, ageHours, `${priceGbp}-${ageHours}-b`, overrides),
  ];
}

const was = backed(5, 24 * 10);

describe("priceFallFor", () => {
  it.each<[string, SummaryDrop[], { nowGbp: number; wasGbp: number } | null]>([
    ["a trusted fall of 30p or more", [...was, ...backed(4.2, 2)], { nowGbp: 4.2, wasGbp: 5 }],
    ["a fall of exactly 30p", [...was, ...backed(4.7, 2)], { nowGbp: 4.7, wasGbp: 5 }],
    ["a third drinker agreeing with the new price", [...was, ...backed(4.2, 2), drop(4.2, 1, "third")], { nowGbp: 4.2, wasGbp: 5 }],
    ["a fall that took the pin days ago", [...was, ...backed(4.2, 24 * 3), drop(4.2, 1, "third")], null],
    ["a fall of 29p", [...was, ...backed(4.71, 2)], null],
    ["a half", [...was, ...backed(2.5, 2, { measure: "half" })], null],
    ["a different drink", [...was, ...backed(4.2, 2, { drink: "Camden Hells" })], null],
    ["a reference that names no drink", [...backed(5, 240, { drink: "Beer" }), ...backed(4.2, 2)], null],
    ["an unchecked newest drop", [...was, drop(4.2, 2, "lone", { priceEvidence: "unchecked" })], null],
    ["an unchecked reference", [drop(5, 240, "lone", { priceEvidence: "unchecked" }), ...backed(4.2, 2)], null],
    ["a newest drop older than 24 hours", [...was, ...backed(4.2, 25)], null],
    ["a reference older than 90 days", [...backed(5, 24 * 91), ...backed(4.2, 2)], null],
    ["no reference", backed(4.2, 2), null],
  ])("%s", (_name, drops, expected) => {
    const fall = priceFallFor(VENUE_ID, drops, new Date(NOW));
    expect(fall && { nowGbp: fall.nowGbp, wasGbp: fall.wasGbp }).toEqual(expected);
  });

  it("names the drink, the venue and when the new price was logged", () => {
    const fall = priceFallFor(VENUE_ID, [...was, ...backed(4.2, 2)], new Date(NOW));
    expect(fall).toEqual({ venueId: VENUE_ID, drink: "Guinness", nowGbp: 4.2, wasGbp: 5, loggedAt: hoursAgo(2) });
    expect(fall && cheaperNowLine(fall)).toBe("Cheaper now: £4.20, was £5.00");
  });
});

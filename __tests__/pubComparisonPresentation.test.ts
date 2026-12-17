import { describe, expect, it } from "vitest";
import type { PubComparisonResultVenue } from "@/lib/pubComparison";
import { comparisonDepartureNote, comparisonDetour, comparisonShareText, comparisonPoll, pubReplySummary } from "@/lib/pubComparisonPresentation";

function venue(overrides: Partial<PubComparisonResultVenue> = {}): PubComparisonResultVenue {
  return {
    id: "venue-a", name: "The Crown", address: "1 Test Street", borough: "Islington",
    items: [], knownSubtotalPence: 1000, totalPence: 1000,
    walk: { status: "routed", minutes: 5, method: "ors", timing: "shared-walking-pace" },
    mapHref: "/map?sel=venue-a", ...overrides,
  };
}

describe("pub comparison decisions", () => {
  it("counts each flexible reply at either pub without turning silence into agreement", () => {
    expect(pubReplySummary([0, 0, 0, 0])).toBeNull();
    expect(pubReplySummary([3, 0, 2, 0])).toEqual({ count: 5, first: 5, second: 2, split: false });
    expect(pubReplySummary([0, 0, 5, 0])).toEqual({ count: 5, first: 5, second: 5, split: false });
    expect(pubReplySummary([3, 2, 0, 0])).toEqual({ count: 5, first: 3, second: 2, split: true });
    expect(pubReplySummary([0, 0, 4, 1])).toEqual({ count: 5, first: 4, second: 4, split: true });
  });

  it("compares the same complete order and keeps pounds separate from minutes", () => {
    expect(comparisonDetour(venue(), venue({ id: "venue-b", totalPence: 800,
      walk: { status: "routed", minutes: 12, method: "ors", timing: "shared-walking-pace" },
    }))).toEqual({ savingPence: 200, extraMinutes: 7 });
  });

  it("refuses a saving based on an incomplete subtotal", () => {
    expect(comparisonDetour(venue(), venue({ totalPence: null, knownSubtotalPence: 100 }))).toBeNull();
  });

  it("refuses walking differences when either route is unavailable", () => {
    expect(comparisonDetour(venue(), venue({
      walk: { status: "unavailable", minutes: null, method: null, timing: null },
    }))).toBeNull();
  });

  it("shares public pub choices without meeting points, people, orders or private URLs", () => {
    const text = comparisonShareText([venue(), venue({ id: "venue-b", name: "The Bell", totalPence: null })]);
    expect(text).toContain("The Crown, 1 Test Street");
    expect(text).toContain("The Bell");
    expect(text).toContain("Order incomplete");
    expect(text).toContain("https://pubmaxxing.com/pubs/venue-a#ledger");
    expect(text).toContain("https://pubmaxxing.com/plan#compare-pubs");
    expect(text).not.toContain("?sel=");
    expect(text).not.toContain("£10");

    const pair = [venue(), venue({ id: "venue-b", totalPence: null, address: "2 Other Street" })];
    const question = comparisonShareText(pair, "either");
    expect(question).toContain("1 only, 2 only, either or neither");
    expect(question).toContain("1. The Crown, 1 Test Street");
    expect(question).toContain("2. The Crown, 2 Other Street");
    expect(question).not.toMatch(/order|£|pence|meeting|walk/i);
    expect(comparisonShareText([venue()], "either")).toEqual(comparisonShareText([venue()]));
    expect(comparisonShareText([...pair, venue({ id: "venue-c" })], "either")).not.toContain("neither");
  });

  it("keeps an overnight station deadline with the right pub and fails closed on incomplete timings", () => {
    const first = venue();
    const second = venue({ id: "venue-b" });
    const input = { by: "00:10", minutes: { "venue-a": "25", "venue-b": "5" } };
    const note = comparisonDepartureNote([second, first], input);
    expect(note).toContain("Back at the station by 00:10");
    expect(note).toContain("Leave pub 1 by 00:05");
    expect(note).toContain("Leave pub 2 by 23:45 the night before");
    expect(note).not.toMatch(/£|Crown|Islington|venue-/);
    expect(comparisonDepartureNote([first, venue({ id: "venue-c" })], input)).toBeNull();
    expect(comparisonDepartureNote([first, second], { ...input, by: "24:10" })).toBeNull();
    for (const minutes of ["", "0", "1.2", "-2", "1e2", "1440"]) {
      expect(comparisonDepartureNote([first], { ...input, minutes: { "venue-a": minutes } })).toBeNull();
    }
  });

  it("keeps same-name poll options distinct and refuses a one-pub ballot", () => {
    expect(comparisonPoll([venue()])).toBeNull();
    const poll = comparisonPoll([venue(), venue({ id: "venue-b", address: "2 Other Street" })]);
    expect(poll?.options).toEqual(["1. The Crown, 1 Test Street", "2. The Crown, 2 Other Street"]);
  });
});

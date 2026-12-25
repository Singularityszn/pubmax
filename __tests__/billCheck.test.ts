// The bill check's one parser and one judge (lib/billCheck.ts): a model's read
// of a bill becomes priced lines, and those lines decide match, mismatch or
// unreadable against the price the drinker typed.

import { describe, expect, it } from "vitest";

import {
  judgeBill,
  parseBillReadAnswer,
} from "@/lib/billCheck";

describe("parseBillReadAnswer", () => {
  it("reads a malformed answer as a bill with no lines", () => {
    expect(parseBillReadAnswer(null)).toEqual({ lines: [] });
    expect(parseBillReadAnswer("Guinness £6.20")).toEqual({ lines: [] });
    expect(parseBillReadAnswer({ lines: "Guinness £6.20" })).toEqual({ lines: [] });
    expect(parseBillReadAnswer({ lines: [null, 4, "x"] })).toEqual({ lines: [] });
  });
});

describe("judgeBill", () => {
  const read = (lines: Array<[string, number]>) => ({
    lines: lines.map(([name, priceGbp]) => ({ name, priceGbp })),
  });

  describe("against the pub and the night it is for", () => {
    const submittedAt = Date.parse("2026-11-06T21:00:00Z");
    const subject = { venueNames: ["The Blackfriar"], submittedAt };
    const billed = (venueName: string | undefined, billedOn: string | undefined) => ({
      ...read([["Guinness", 6.2]]),
      ...(venueName ? { venueName } : {}),
      ...(billedOn ? { billedOn } : {}),
    });

    it("matches a short pub name exactly, never as part of a longer one", () => {
      const cow = { venueNames: ["The Cow"], submittedAt };
      expect(judgeBill(billed("THE COW", "2026-11-05"), 6.2, "Guinness", undefined, undefined, cow).result).toBe("match");
      expect(judgeBill(billed("The Cowshed", "2026-11-05"), 6.2, "Guinness", undefined, undefined, cow).result).toBe("mismatch");
    });

    it("never matches a bill from another pub, however well its price agrees", () => {
      expect(judgeBill(billed("The Crown & Anchor", "2026-11-05"), 6.2, "Guinness", undefined, undefined, subject).result)
        .toBe("mismatch");
    });

    it("never matches an old bill or one dated after the price", () => {
      expect(judgeBill(billed("The Blackfriar", "2025-11-05"), 6.2, "Guinness", undefined, undefined, subject).result)
        .toBe("mismatch");
      expect(judgeBill(billed("The Blackfriar", "2026-11-09"), 6.2, "Guinness", undefined, undefined, subject).result)
        .toBe("mismatch");
    });
  });

  it("answers match when a line holds the submitted price to the penny, keeping only that line", () => {
    expect(judgeBill(read([["Crisps", 1.5], ["Guinness", 6.2], ["Lager", 5.8]]), 6.2, "Guinness")).toEqual({
      result: "match",
      lines: [{ name: "Guinness", priceGbp: 6.2 }],
    });
  });

  it.each([
    "2/3 pint Guinness", "Guinness third", "Heineken 330ml", "Heineken 33cl",
    "Heineken 0.33l", "Bottle of Peroni", "Peroni bottled", "Can of Heineken", "Heineken canned",
  ])("does not verify a pint from the explicit non-pint line %s", (name) => {
    const lines = read([[name, 5.5]]);
    expect(judgeBill(lines, 5.5, "Beer", "pint").result).not.toBe("match");
    expect(judgeBill(lines, 5.5, name, "pint").result).not.toBe("match");
    expect(judgeBill(read([["Heineken", 5.5]]), 5.5, name, "pint").result).not.toBe("match");
  });

  it("never lets an item of another category confirm a bare category", () => {
    expect(judgeBill(read([["Chips", 6.2]]), 6.2, "Beer").result).toBe("unreadable");
    expect(judgeBill(read([["House Merlot 175ml", 6.2]]), 6.2, "Beer").result).toBe("unreadable");
    expect(judgeBill(read([["Pint of Guinness", 6.8], ["Chips", 6.2]]), 6.2, "Beer").result).toBe("mismatch");
  });

  it.each([
    "Half-pint Guinness",
    "1/2-pint Guinness",
    "½-pint Guinness",
    "Guinness half-pint",
    "Guinness 1/2-pint",
    "Guinness ½-pint",
  ])("checks the complete half-pint serving in %s on either side", (served) => {
    const servedBill = read([[served, 2.6]]);
    const plainBill = read([["Guinness", 2.6]]);
    expect(judgeBill(servedBill, 2.6, "Guinness", "half").result).toBe("match");
    expect(judgeBill(plainBill, 2.6, served, "half").result).toBe("match");
    expect(judgeBill(servedBill, 2.6, served, "half").result).toBe("match");
    expect(judgeBill(servedBill, 2.6, "Guinness half pint", "half").result).toBe("match");
    expect(judgeBill(servedBill, 2.6, "Guinness", "pint").result).toBe("mismatch");
    expect(judgeBill(plainBill, 2.6, served, "pint").result).toBe("mismatch");
    expect(judgeBill(servedBill, 2.6, served, "pint").result).toBe("mismatch");
    expect(judgeBill(read([["Pint Guinness", 2.6]]), 2.6, served).result).toBe("mismatch");
    expect(judgeBill(servedBill, 2.6, "Guinness pint").result).toBe("mismatch");
  });
});

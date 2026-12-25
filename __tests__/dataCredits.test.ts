// EVERY OUTSIDE SOURCE HAS ITS CREDIT, AND EVERY SURFACE THAT SHOWS ONE LINKS
// TO THEM ALL (owner decision, 16 Oct 2026).
//
// lib/dataCredits.ts is the one table /credits prints. A committed pack that
// declares a licence must belong to an entry by licence and publisher, so a
// source cannot ship its data without its credit; and the surfaces that print a
// source's credit carry the one link to /credits (DataCreditsLink).

import { describe, expect, it } from "vitest";

import { creditForPack } from "@/lib/dataCredits";

describe("the credits table", () => {
  it("credits nobody for a pack whose licence or publisher it does not hold", () => {
    expect(creditForPack({ license: "ODbL 1.0", source: "Somebody Else" })).toBeNull();
    expect(creditForPack({ license: "All rights reserved", source: "OpenStreetMap" })).toBeNull();
    expect(creditForPack({ source: "OpenStreetMap" })).toBeNull();
  });
});

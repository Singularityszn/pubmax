import { describe, it, expect } from "vitest";

import {
  toLedgerEntry,
  ledgerClaimDrops,
  buildVenueClaims,
  type LedgerSourceDrop,
} from "@/lib/ledger";
import { ANON_HANDLE_LABEL } from "@/lib/pintDropShared";

function makeDrop(overrides: Partial<LedgerSourceDrop> = {}): LedgerSourceDrop {
  return {
    id: "drop-1",
    handle: "@regular",
    drink: "Lager",
    priceGbp: 5.5,
    passedDownNote: "",
    era: "",
    provenance: "anecdote",
    createdAt: "2024-06-03T12:00:00.000Z",
    ...overrides,
  };
}

describe("toLedgerEntry", () => {
  it("keeps the recorded serving in both the ledger and the claim", () => {
    const drop = makeDrop({ drink: "", measure: "half", priceGbp: 3 });
    expect(toLedgerEntry(drop).note).toBe("Logged a half at £3.00.");
    expect(buildVenueClaims({}, ledgerClaimDrops([drop]))[0]?.content).toBe("Logged a half at £3.00.");
  });

  it("shows an anonymous drop as the withheld label, never as a handle", () => {
    const entry = toLedgerEntry(makeDrop({ handle: ANON_HANDLE_LABEL }));
    expect(entry.handle).toBe("a PUBMAXXER");
  });
});

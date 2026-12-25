import { describe, expect, it } from "vitest";

// F4: public-page redaction for the Family Table (legacy / ledger-only drops).
// The public /ledger/[id] page must not render a legacy drop's full handle,
// price, or note body — redactFamilyTableEntries is the pure seam it renders
// through. True viewer-gating waits for Supabase Auth; this pins the redaction.
import {
  buildFamilyTableEntries,
  isFamilyTableOwner,
  redactFamilyTableEntries,
  resolveFamilyTableDisplay,
  type LedgerSourceDrop,
} from "@/lib/ledger";
import { defined } from "@/__tests__/helpers/defined";

function isFullFamilyEntry(
  entry: ReturnType<typeof resolveFamilyTableDisplay>[number],
): entry is ReturnType<typeof buildFamilyTableEntries>[number] {
  return "note" in entry;
}

function makeDrop(overrides: Partial<LedgerSourceDrop> = {}): LedgerSourceDrop {
  return {
    id: "drop-1",
    handle: "@karan_m",
    drink: "Stout",
    priceGbp: 6.1,
    passedDownNote: "Grandad's corner seat, every Friday since '74.",
    era: "1970s",
    provenance: "anecdote",
    createdAt: "2024-06-03T12:00:00.000Z",
    ...overrides,
  };
}

describe("redactFamilyTableEntries (public Family Table)", () => {
  it("redacts the handle and OMITS price and note entirely", () => {
    const entries = buildFamilyTableEntries([makeDrop()]);
    const [redacted] = redactFamilyTableEntries(entries);

    expect(defined(redacted).handle).toBe("K. M.");
    // Omitted at the object level, not just nulled — the keys must be gone so
    // no render site can reach the private fields.
    expect("note" in defined(redacted)).toBe(false);
    expect("priceLabel" in defined(redacted)).toBe(false);
    const blob = JSON.stringify(redacted);
    expect(blob).not.toContain("Grandad");
    expect(blob).not.toContain("6.1");
    expect(blob).not.toContain("karan");
  });

  it("redacts a priced-but-noteless entry's fallback note too (price never leaks)", () => {
    // toLedgerEntry synthesises "Logged <drink> at <price>." for a priced,
    // noteless drop — that fallback carries the price, so it must go as well.
    const entries = buildFamilyTableEntries([makeDrop({ passedDownNote: "" })]);
    expect(entries).toHaveLength(1); // sanity: it survives composition
    const blob = JSON.stringify(redactFamilyTableEntries(entries));
    expect(blob).not.toContain("6.1");
    expect(blob).not.toContain("Logged");
  });
});

describe("resolveFamilyTableDisplay (viewer-aware ledger privacy)", () => {
  const sources = [
    makeDrop({ id: "legacy-1", handle: "@karan_m" }),
    makeDrop({ id: "legacy-2", handle: "@other_hand", passedDownNote: "Secret family lore." }),
  ];
  const entries = buildFamilyTableEntries(sources);

  it("redacts every entry when no viewer is supplied", () => {
    const display = resolveFamilyTableDisplay(entries, sources);
    expect(display).toHaveLength(2);
    for (const row of display) {
      expect("note" in row).toBe(false);
    }
    expect(defined(display[0]).handle).toBe("K. M.");
  });

  it("shows the full entry to the drop author via ?viewer=", () => {
    const display = resolveFamilyTableDisplay(entries, sources, "karan_m");
    const mine = defined(display[0]);
    const theirs = display[1];
    expect(isFullFamilyEntry(mine)).toBe(true);
    if (isFullFamilyEntry(mine)) expect(mine.note).toContain("Grandad");
    expect(isFullFamilyEntry(defined(theirs))).toBe(false);
  });

  it("isFamilyTableOwner matches normalised handles only", () => {
    expect(isFamilyTableOwner("@karan_m", "karan_m")).toBe(true);
    expect(isFamilyTableOwner("karan_m", "@Karan_M")).toBe(true);
    expect(isFamilyTableOwner("@karan_m", "other")).toBe(false);
    expect(isFamilyTableOwner("", null)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import {
  buildPalTaste,
  palTasteAsk,
  palTastePreamble,
  type PalTasteDiaryInput,
  type PalTasteDropInput,
  type PalTastePlace,
} from "@/lib/palTaste";

const PLACES: Record<string, PalTastePlace> = {
  crown: { name: "The Crown", patch: "Soho" },
  lamb: { name: "The Lamb", patch: "Bloomsbury" },
  dog: { name: "The Dog", patch: "Soho" },
  anchor: { name: "The Anchor", patch: "Borough" },
  ship: { name: "The Ship", patch: "Wapping" },
};
const placeOf = (venueId: string) => PLACES[venueId] ?? null;

function diary(venueId: string, visitedOn: string, rating: number | null = null): PalTasteDiaryInput {
  return { venueId, venueName: PLACES[venueId]?.name ?? "", visitedOn, rating };
}

function drop(venueId: string, day: string, extra: Partial<PalTasteDropInput> = {}): PalTasteDropInput {
  return { venueId, day, drink: "Guinness", pintPriceGbp: null, vibeTags: [], ...extra };
}

describe("buildPalTaste", () => {
  it("reads patches, regulars, ratings, drinks and vibes from the person's own logs", () => {
    const taste = buildPalTaste({
      diary: [
        diary("crown", "2026-09-04", 3),
        diary("crown", "2026-09-11", 5),
        diary("dog", "2026-09-18", 4),
        diary("lamb", "2026-09-25", 1.5),
      ],
      drops: [
        drop("crown", "2026-10-02", { pintPriceGbp: 5.5, vibeTags: ["quiet pint", "old local"] }),
        drop("dog", "2026-10-09", { pintPriceGbp: 6.1, vibeTags: ["quiet pint"] }),
        drop("dog", "2026-10-09", { drink: "Camden Hells", pintPriceGbp: 5.9 }),
      ],
      saved: [
        { venueId: "anchor", venueName: "The Anchor", listType: "Want to Visit" },
        { venueId: "crown", venueName: "The Crown", listType: "Want to Visit" },
      ],
      placeOf,
    });
    expect(taste).toMatchObject({
      visits: 6,
      distinctPubs: 3,
      patches: ["Soho", "Bloomsbury"],
      regulars: ["The Crown", "The Dog"],
      loved: ["The Crown", "The Dog"],
      notKeen: ["The Lamb"],
      drinks: ["Guinness", "Camden Hells"],
      usualPintGbp: 5.9,
      vibes: ["quiet pint", "old local"],
      wishlist: ["The Anchor"],
    });
  });

  it("keeps a diary usual as a venue preference with its pub and day, never as a drink logged", () => {
    const taste = buildPalTaste({
      diary: [
        { ...diary("crown", "2026-09-04"), usualDrink: "Guinness" },
        { ...diary("crown", "2026-10-02"), usualDrink: "Camden Hells" },
        { ...diary("dog", "2026-10-05"), usualDrink: "  " },
        { ...diary("lamb", "2026-10-06"), usualDrink: "London Pride" },
      ],
      drops: [],
      saved: [],
      placeOf,
    });
    expect(taste?.usuals).toEqual([
      { drink: "London Pride", venue: "The Lamb", on: "2026-10-06" },
      { drink: "Camden Hells", venue: "The Crown", on: "2026-10-02" },
    ]);
    expect(taste?.drinks).toEqual([]);
    expect(taste?.lastVisit).toEqual({ name: "The Lamb", on: "2026-10-06", usualDrink: "London Pride" });
  });

  it("uses only pint prices and needs two of them for a usual pint", () => {
    const one = buildPalTaste({ diary: [], drops: [drop("crown", "2026-10-02", { pintPriceGbp: 5 })], saved: [], placeOf });
    expect(one?.usualPintGbp).toBeNull();
    const halfOnly = buildPalTaste({
      diary: [],
      drops: [drop("crown", "2026-10-02", { pintPriceGbp: null }), drop("dog", "2026-10-03", { pintPriceGbp: null })],
      saved: [],
      placeOf,
    });
    expect(halfOnly?.usualPintGbp).toBeNull();
  });
});

describe("palTastePreamble", () => {
  it("recalls the last visit's recorded drink price without inventing a bill total", () => {
    const last = buildPalTaste({
      diary: [diary("crown", "2026-10-10")],
      drops: [
        drop("crown", "2026-10-10", { drink: "Camden Hells", pintPriceGbp: 5.8 }),
        drop("crown", "2026-10-09", { drink: "Guinness", pintPriceGbp: 6.2 }),
        drop("dog", "2026-10-09", { drink: "Ale", pintPriceGbp: 5 }),
      ], saved: [], placeOf,
    });
    const context = palTastePreamble(last, "third").join("\n");
    expect(context).toContain("At that visit they recorded Camden Hells at £5.80 a pint.");
    expect(context).toContain("These are recorded prices, not a bill total or proof of what they drank.");
    expect(context).not.toContain("£6.20");
    expect(context).not.toContain("spent £");
  });
});

describe("palTasteAsk", () => {
  const known = ["Soho", "Camden", "Shoreditch"];

  it("builds an ask the router reads from their patch, vibe and usual price", () => {
    const taste = buildPalTaste({
      diary: [],
      drops: [
        drop("crown", "2026-10-02", { pintPriceGbp: 5.5, vibeTags: ["quiet pint"] }),
        drop("dog", "2026-10-09", { pintPriceGbp: 5.7 }),
      ],
      saved: [],
      placeOf,
    });
    expect(palTasteAsk(taste, known)).toEqual({
      query: "quiet pub in Soho under £6",
      because: "Going off Soho, your usual patch, the quiet pints you log and about what you usually pay.",
    });
  });
});

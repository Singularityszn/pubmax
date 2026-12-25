import { describe, expect, it } from "vitest";

import { pintDropDrinksForMenu } from "@/lib/pintDropDrinks";
import type { PintDrop } from "@/lib/pintDropShared";

const OBSERVED = "2026-09-03T18:00:00.000Z";

function drop(overrides: Partial<PintDrop> = {}): PintDrop {
  return {
    id: "drop-1",
    venueId: "venue-test",
    handle: "@tester",
    drink: "Negroni",
    priceGbp: 9.5,
    passedDownNote: "",
    era: "",
    provenance: "contributor",
    status: "visible",
    visibility: "public",
    createdAt: OBSERVED,
    ...overrides,
  };
}

describe("pintDropDrinksForMenu", () => {
  it("projects a priced drop into a stable, parser-classified Drink with Pint Drop provenance", () => {
    const drops = [drop({ id: "drop-negroni", drink: "  Negroni  " })];

    const first = pintDropDrinksForMenu(drops, []);
    const second = pintDropDrinksForMenu(drops, []);

    expect(first).toEqual(second);
    expect(first).toEqual([
      expect.objectContaining({
        id: "pint-drop-drop-negroni",
        category: "gin",
        name: "Negroni",
        priceGbp: 9.5,
        provenance: {
          source: "Pint Drop",
          licence: "community contribution",
          observedAt: OBSERVED,
        },
      }),
    ]);
  });

  it("keeps hidden and friends-only rows out of a signed-out menu and drops unknown or invalid prices", () => {
    const projected = pintDropDrinksForMenu(
      [
        drop({ id: "public", drink: "Cola", priceGbp: 2.5 }),
        drop({ id: "anonymous", drink: "Lager", priceGbp: 5, visibility: "anonymous" }),
        drop({ id: "friends", drink: "Gin", priceGbp: 7, visibility: "friends" }),
        drop({ id: "legacy", drink: "Whisky", priceGbp: 8, visibility: "legacy" }),
        drop({ id: "hidden", drink: "Rum", priceGbp: 8, status: "hidden" }),
        drop({ id: "note-only", drink: "Coffee", priceGbp: null }),
        drop({ id: "zero", drink: "Lager", priceGbp: 0 }),
        drop({ id: "negative", drink: "Lager", priceGbp: -1 }),
        drop({ id: "nan", drink: "Beer", priceGbp: Number.NaN }),
        drop({ id: "infinite", drink: "Beer", priceGbp: Number.POSITIVE_INFINITY }),
        drop({ id: "unknown", drink: "The usual", priceGbp: 6 }),
      ],
      [],
    );

    expect(projected.map((drink) => drink.id)).toEqual([
      "pint-drop-public",
      "pint-drop-anonymous",
    ]);
    expect(projected.every((drink) => drink.priceGbp !== 0)).toBe(true);
    expect(projected.every((drink) => Number.isFinite(drink.priceGbp))).toBe(true);
  });
});

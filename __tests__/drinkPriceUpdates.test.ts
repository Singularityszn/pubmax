import { describe, it, expect } from "vitest";
import {
  isValidDrinkPriceUpdate,
  parseDrinkPriceUpdates,
  mergeDrinkPriceUpdates,
  applyDrinkPriceUpdatesToMenu,
  DRINK_PRICE_UPDATE_PROVENANCE,
  type DrinkPriceUpdate,
  type DrinkMenuRow,
} from "@/lib/drinkPriceUpdates";
import type { Drink } from "@/lib/drinks";
import { defined } from "@/__tests__/helpers/defined";

const NOW = Date.parse("2026-07-07T12:00:00.000Z");

function makeUpdate(overrides: Partial<DrinkPriceUpdate> = {}): DrinkPriceUpdate {
  return {
    venueKey: "the test arms|1 test street|51.50000|-0.10000",
    drinkName: "Doom Bar",
    category: "beer",
    priceGbp: 5.29,
    source: {
      label: "J D Wetherspoon — official site",
      url: "https://www.jdwetherspoon.com/pubs/all-pubs/the-test-arms",
      licence: "All rights reserved — first-party publisher, attributed use only.",
    },
    observedAt: "2026-07-01T00:00:00.000Z",
    lane: "publisher",
    ...overrides,
  };
}

function makeRow(overrides: Partial<DrinkMenuRow> = {}): DrinkMenuRow {
  return {
    venueKey: "the test arms|1 test street|51.50000|-0.10000",
    drinkName: "Doom Bar",
    category: "beer",
    priceGbp: 6.5,
    latestContributorAt: null,
    ...overrides,
  };
}

describe("isValidDrinkPriceUpdate", () => {
  it("requires a labelled, http(s), LICENCED source (governance: source+licence+observedAt)", () => {
    expect(isValidDrinkPriceUpdate({ ...makeUpdate(), source: null }, NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate({ ...makeUpdate(), source: "nope" }, NOW)).toBe(false);
    expect(
      isValidDrinkPriceUpdate(makeUpdate({ source: { label: "", url: "https://x.com", licence: "X" } }), NOW),
    ).toBe(false);
    expect(
      isValidDrinkPriceUpdate(makeUpdate({ source: { label: "X", url: "not-a-url", licence: "X" } }), NOW),
    ).toBe(false);
    // Empty-string url (falsy-string branch of the http(s) guard).
    expect(
      isValidDrinkPriceUpdate(makeUpdate({ source: { label: "X", url: "", licence: "X" } }), NOW),
    ).toBe(false);
    expect(
      isValidDrinkPriceUpdate(makeUpdate({ source: { label: "X", url: "ftp://x.com", licence: "X" } }), NOW),
    ).toBe(false);
    // Missing licence — a source without a documented licence is not permissible.
    expect(
      isValidDrinkPriceUpdate(makeUpdate({ source: { label: "X", url: "https://x.com", licence: "" } }), NOW),
    ).toBe(false);
  });

  it("rejects a missing/invalid/future observedAt (never present stale-or-fake as live)", () => {
    expect(isValidDrinkPriceUpdate(makeUpdate({ observedAt: "" }), NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate(makeUpdate({ observedAt: "yesterday" }), NOW)).toBe(false);
    // A future observation is a data error.
    expect(isValidDrinkPriceUpdate(makeUpdate({ observedAt: "2026-07-08T00:00:00.000Z" }), NOW)).toBe(false);
  });
});

describe("parseDrinkPriceUpdates", () => {
  it("retains uncertain dates and prefers a valid observation in either order", () => {
    for (const observedAt of [undefined, "invalid", "2999-01-01"]) {
      const uncertain = { ...makeUpdate(), priceGbp: 5, observedAt };
      const valid = makeUpdate({ priceGbp: 8 });
      expect(parseDrinkPriceUpdates([uncertain], NOW)[0]).toMatchObject({ priceGbp: 5, observedAt: observedAt ?? "" });
      expect(parseDrinkPriceUpdates([uncertain, valid], NOW)[0]?.priceGbp).toBe(8);
      expect(parseDrinkPriceUpdates([valid, uncertain], NOW)[0]?.priceGbp).toBe(8);
      expect(parseDrinkPriceUpdates([{ ...uncertain, priceGbp: -1 }], NOW)).toEqual([]);
    }
  });

  it("ignores an OLDER duplicate arriving after the newest (order-independent)", () => {
    const parsed = parseDrinkPriceUpdates(
      [
        makeUpdate({ priceGbp: 5.9, observedAt: "2026-07-02T00:00:00.000Z" }),
        // Same key, older observedAt, appears SECOND — must not overwrite the newer one.
        makeUpdate({ priceGbp: 5.0, observedAt: "2026-06-01T00:00:00.000Z" }),
      ],
      NOW,
    );
    expect(parsed).toHaveLength(1);
    expect(defined(parsed[0]).priceGbp).toBe(5.9);
  });

  it("treats different drinks at the same venue as independent rows", () => {
    const parsed = parseDrinkPriceUpdates(
      [makeUpdate({ drinkName: "Doom Bar" }), makeUpdate({ drinkName: "Guinness", category: "beer" })],
      NOW,
    );
    expect(parsed).toHaveLength(2);
  });
});

describe("mergeDrinkPriceUpdates precedence", () => {
  const keyFor = (row: DrinkMenuRow) => row.venueKey;

  it.each(["", "invalid", "2999-01-01"])("ranks a valid community date above %s", (observedAt) => {
    const row = makeRow({ priceGbp: 8, latestContributorAt: "2020-01-01" });
    expect(mergeDrinkPriceUpdates([row], [makeUpdate({ priceGbp: 5, observedAt })], keyFor)[0]?.priceGbp).toBe(8);
  });

  it("a sourced update overrides the baseline price and stamps attribution", () => {
    const row = makeRow();
    const [merged] = mergeDrinkPriceUpdates([row], [makeUpdate({ priceGbp: 4.99 })], keyFor);
    expect(defined(merged).priceGbp).toBe(4.99);
    expect(defined(merged).sourcedPrice).not.toBeNull();
    expect(defined(merged).sourcedPrice?.provenance).toBe(DRINK_PRICE_UPDATE_PROVENANCE);
    expect(defined(merged).sourcedPrice?.provenance).toBe("sourced");
    expect(defined(merged).sourcedPrice?.sourceUrl).toBe(
      "https://www.jdwetherspoon.com/pubs/all-pubs/the-test-arms",
    );
    expect(defined(merged).sourcedPrice?.licence).toContain("first-party");
    expect(defined(merged).sourcedPrice?.observedAt).toBe("2026-07-01T00:00:00.000Z");
  });

  it("an update for a DIFFERENT drink at the same venue does not affect this row", () => {
    const row = makeRow({ drinkName: "Guinness" });
    const [merged] = mergeDrinkPriceUpdates([row], [makeUpdate({ drinkName: "Doom Bar" })], keyFor);
    expect(defined(merged).priceGbp).toBe(6.5);
    expect(defined(merged).sourcedPrice).toBeNull();
  });

  it("a FRESHER community observation beats the sourced update (community stays live)", () => {
    const row: DrinkMenuRow = {
      ...makeRow(),
      priceGbp: 4.5,
      latestContributorAt: "2026-07-05T00:00:00.000Z", // after the update's observedAt
    };
    const [merged] = mergeDrinkPriceUpdates(
      [row],
      [makeUpdate({ priceGbp: 5.5, observedAt: "2026-07-01T00:00:00.000Z" })],
      keyFor,
    );
    // The community price is untouched; the update is ignored.
    expect(defined(merged).priceGbp).toBe(4.5);
    expect(defined(merged).sourcedPrice).toBeNull();
  });

  it("a STALE community observation does NOT block a fresher sourced update", () => {
    const row: DrinkMenuRow = {
      ...makeRow(),
      priceGbp: 4.5,
      latestContributorAt: "2026-06-01T00:00:00.000Z", // BEFORE the update
    };
    const [merged] = mergeDrinkPriceUpdates(
      [row],
      [makeUpdate({ priceGbp: 5.5, observedAt: "2026-07-01T00:00:00.000Z" })],
      keyFor,
    );
    expect(defined(merged).priceGbp).toBe(5.5);
    expect(defined(merged).sourcedPrice?.provenance).toBe("sourced");
  });
});

describe("drink menu materialisation from updates", () => {
  function makeDrink(overrides: Partial<Drink> = {}): Drink {
    return {
      id: "drink-doom-bar",
      category: "beer",
      name: "Doom Bar",
      priceGbp: 6.5,
      servingSize: "pint",
      provenance: {
        source: "app-dataset",
        licence: "first-party",
        observedAt: "2026-07-01T12:00:00.000Z",
      },
      ...overrides,
    };
  }

  it("updates matching menu drinks and appends new drinks for the same venue", () => {
    const venueKey = "the test arms|1 test street|51.50000|-0.10000";
    const menu = applyDrinkPriceUpdatesToMenu(
      venueKey,
      [makeDrink()],
      [
        makeUpdate({ drinkName: "Doom Bar", priceGbp: 4.99, servingSize: "pint" }),
        makeUpdate({
          drinkName: "Lucky Saint 0.5%",
          priceGbp: 4.6,
          producer: "Lucky Saint",
          abv: 0.5,
        }),
        makeUpdate({
          venueKey: "elsewhere|1 test street|51.50000|-0.10000",
          drinkName: "Ignored",
          priceGbp: 1,
        }),
      ],
    );

    expect(menu).toHaveLength(2);
    expect(menu.find((d) => d.name === "Doom Bar")!.priceGbp).toBe(4.99);
    expect(menu.find((d) => d.name === "Doom Bar")!.id).toBe("drink-doom-bar");
    expect(menu.find((d) => d.name === "Lucky Saint 0.5%")!.alcoholType).toBe("low-no");
    expect(menu.some((d) => d.name === "Ignored")).toBe(false);
  });

  it("prefers valid observations over undated or future prices in both menu paths", () => {
    const venueKey = "the test arms|1 test street|51.50000|-0.10000";
    for (const date of ["", "invalid", "2099-01-01"]) {
      const uncertain = makeUpdate({ servingSize: "pint", priceGbp: 5, observedAt: date });
      const valid = makeUpdate({ servingSize: "pint", priceGbp: 8, observedAt: "2020-01-01" });
      for (const updates of [[uncertain, valid], [valid, uncertain]]) {
        for (const existing of [[], [makeDrink()]]) {
          expect(applyDrinkPriceUpdatesToMenu(venueKey, existing, updates)[0]?.priceGbp).toBe(8);
        }
      }
      expect(applyDrinkPriceUpdatesToMenu(venueKey, [], [uncertain])[0]?.priceGbp).toBe(5);
    }
  });
});

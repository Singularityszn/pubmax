import { describe, it, expect } from "vitest";
import {
  isValidDrinkPriceUpdate,
  parseDrinkPriceUpdates,
  mergeDrinkPriceUpdates,
  drinkFromPriceUpdate,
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
  it("accepts a well-formed update", () => {
    expect(isValidDrinkPriceUpdate(makeUpdate(), NOW)).toBe(true);
    // price 0 (free-drink promo) is allowed.
    expect(isValidDrinkPriceUpdate(makeUpdate({ priceGbp: 0 }), NOW)).toBe(true);
    // Coffee is a first-class DrinkCategory, not an outside-taxonomy token.
    expect(
      isValidDrinkPriceUpdate(makeUpdate({ drinkName: "Flat white", category: "coffee" }), NOW),
    ).toBe(true);
  });

  it("rejects non-objects and missing fields", () => {
    expect(isValidDrinkPriceUpdate(null, NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate(undefined, NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate("nope", NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate(42, NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate({}, NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate(makeUpdate({ venueKey: "" }), NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate(makeUpdate({ drinkName: "" }), NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate({ ...makeUpdate(), category: "" }, NOW)).toBe(false);
    // tea is not a DrinkCategory (cider likewise lives under beer/other).
    expect(isValidDrinkPriceUpdate({ ...makeUpdate(), category: "tea" }, NOW)).toBe(false);
  });

  it("rejects bad prices", () => {
    expect(isValidDrinkPriceUpdate({ ...makeUpdate(), priceGbp: "5.5" }, NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate(makeUpdate({ priceGbp: -1 }), NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate({ ...makeUpdate(), priceGbp: NaN }, NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate({ ...makeUpdate(), priceGbp: Infinity }, NOW)).toBe(false);
  });

  it("rejects malformed optional metadata", () => {
    expect(isValidDrinkPriceUpdate(makeUpdate({ producer: "Adnams", abv: 0.5 }), NOW)).toBe(true);
    expect(isValidDrinkPriceUpdate({ ...makeUpdate(), producer: "" }, NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate({ ...makeUpdate(), style: "" }, NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate({ ...makeUpdate(), region: "" }, NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate({ ...makeUpdate(), servingSize: "" }, NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate({ ...makeUpdate(), abv: -0.1 }, NOW)).toBe(false);
    expect(isValidDrinkPriceUpdate({ ...makeUpdate(), abv: 101 }, NOW)).toBe(false);
  });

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
  it("drops bad rows and keeps good ones", () => {
    const parsed = parseDrinkPriceUpdates(
      [makeUpdate(), { garbage: true }, makeUpdate({ drinkName: "Lager", priceGbp: -3 })],
      NOW,
    );
    expect(parsed).toHaveLength(1);
    expect(defined(parsed[0]).drinkName).toBe("Doom Bar");
  });

  it("accepts a { updates: [...] } envelope", () => {
    const parsed = parseDrinkPriceUpdates({ updates: [makeUpdate()] }, NOW);
    expect(parsed).toHaveLength(1);
  });

  it("returns [] for non-array, non-envelope input", () => {
    expect(parseDrinkPriceUpdates(null, NOW)).toEqual([]);
    expect(parseDrinkPriceUpdates("nope", NOW)).toEqual([]);
    expect(parseDrinkPriceUpdates(42, NOW)).toEqual([]);
    expect(parseDrinkPriceUpdates({}, NOW)).toEqual([]);
  });

  it("keeps only the newest observation per venue+drink+category", () => {
    const parsed = parseDrinkPriceUpdates(
      [
        makeUpdate({ priceGbp: 5.0, observedAt: "2026-06-01T00:00:00.000Z" }),
        makeUpdate({ priceGbp: 5.9, observedAt: "2026-07-02T00:00:00.000Z" }),
      ],
      NOW,
    );
    expect(parsed).toHaveLength(1);
    expect(defined(parsed[0]).priceGbp).toBe(5.9);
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

  it("treats the same drink name in a different valid category as an independent row", () => {
    const parsed = parseDrinkPriceUpdates(
      [
        makeUpdate({ drinkName: "House Blend", category: "wine" }),
        makeUpdate({ drinkName: "House Blend", category: "cocktail" }),
      ],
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

  it("ranks a valid listed date above a future community date", () => {
    const row = makeRow({ priceGbp: 5, latestContributorAt: "2999-01-01" });
    expect(mergeDrinkPriceUpdates([row], [makeUpdate({ priceGbp: 8, observedAt: "2020-01-01" })], keyFor)[0]?.priceGbp).toBe(8);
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

  it("no update for this venue+drink → baseline stands, sourcedPrice null", () => {
    const row = makeRow();
    const [merged] = mergeDrinkPriceUpdates([row], [], keyFor);
    expect(defined(merged).priceGbp).toBe(6.5);
    expect(defined(merged).sourcedPrice).toBeNull();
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

  it("a community observation EQUALLY as fresh as the update also wins (>= not >)", () => {
    const row: DrinkMenuRow = {
      ...makeRow(),
      priceGbp: 4.5,
      latestContributorAt: "2026-07-01T00:00:00.000Z",
    };
    const [merged] = mergeDrinkPriceUpdates(
      [row],
      [makeUpdate({ priceGbp: 5.5, observedAt: "2026-07-01T00:00:00.000Z" })],
      keyFor,
    );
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

  it("preserves extra fields on the row (generic over T extends DrinkMenuRow)", () => {
    type ExtendedRow = DrinkMenuRow & { drinkId: string };
    const row: ExtendedRow = { ...makeRow(), drinkId: "abc123" };
    const [merged] = mergeDrinkPriceUpdates([row], [makeUpdate()], keyFor);
    expect(defined(merged).drinkId).toBe("abc123");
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

  it("turns an update into a stable Drink with provenance and low/no classification", () => {
    const drink = drinkFromPriceUpdate(
      makeUpdate({
        drinkName: "Lucky Saint 0.5%",
        priceGbp: 4.6,
        producer: "Lucky Saint",
        abv: 0.5,
        style: "Low-alcohol lager",
        servingSize: "330ml bottle",
      }),
    );

    expect(drink.id).toMatch(/^drink-/);
    expect(drink.name).toBe("Lucky Saint 0.5%");
    expect(drink.priceGbp).toBe(4.6);
    expect(drink.alcoholType).toBe("low-no");
    expect(drink.provenance).toEqual({
      source: "J D Wetherspoon — official site",
      sourceUrl: "https://www.jdwetherspoon.com/pubs/all-pubs/the-test-arms",
      licence: "All rights reserved — first-party publisher, attributed use only.",
      observedAt: "2026-07-01T00:00:00.000Z",
      lane: "drink-price-update",
    });
  });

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

  it("selects the newest price for equivalent serving labels", () => {
    const older = makeUpdate({ drinkName: "House wine", category: "wine", servingSize: "175ml", priceGbp: 5, observedAt: "2020-01-01" });
    const newer = makeUpdate({ drinkName: "House wine", category: "wine", servingSize: "175 ml", priceGbp: 8, observedAt: "2021-01-01" });
    for (const updates of [[older, newer], [newer, older]]) {
      expect(parseDrinkPriceUpdates(updates, NOW).map((row) => row.priceGbp)).toEqual([8]);
      expect(applyDrinkPriceUpdatesToMenu(older.venueKey, [], updates).map((drink) => drink.priceGbp)).toEqual([8]);
      const existing = makeDrink({ name: "House wine", category: "wine", servingSize: "175ml" });
      expect(applyDrinkPriceUpdatesToMenu(older.venueKey, [existing], updates).map((drink) => drink.priceGbp)).toEqual([8]);
      const row = makeRow({ drinkName: "House wine", category: "wine", servingSize: "175ml" });
      expect(mergeDrinkPriceUpdates([row], updates, (item) => item.venueKey)[0]?.priceGbp).toBe(8);
    }
  });

  it("selects the cheaper equal-date price in each menu path", () => {
    for (const observedAt of ["2020-01-01", "", "invalid", "2999-01-01"]) {
      const expensive = makeUpdate({ drinkName: "House wine", category: "wine", servingSize: "175ml", priceGbp: 8, observedAt });
      const cheap = { ...expensive, priceGbp: 5 };
      for (const updates of [[expensive, cheap], [cheap, expensive]]) {
        expect(parseDrinkPriceUpdates(updates, NOW)[0]?.priceGbp).toBe(5);
        expect(applyDrinkPriceUpdatesToMenu(expensive.venueKey, [], updates)[0]?.priceGbp).toBe(5);
        const existing = makeDrink({ name: "House wine", category: "wine", servingSize: "175ml" });
        expect(applyDrinkPriceUpdatesToMenu(expensive.venueKey, [existing], updates)[0]?.priceGbp).toBe(5);
        const row = makeRow({ drinkName: "House wine", category: "wine", servingSize: "175ml" });
        expect(mergeDrinkPriceUpdates([row], updates, (item) => item.venueKey)[0]?.priceGbp).toBe(5);
      }
    }
  });

  it("appends the newest price for a stated serving across reads", () => {
    const venueKey = "the test arms|1 test street|51.50000|-0.10000";
    const menu = applyDrinkPriceUpdatesToMenu(venueKey, [], [
      makeUpdate({ drinkName: "Python Premium Lager", servingSize: "pint", priceGbp: 6.7, observedAt: "2026-07-02T00:00:00.000Z" }),
      makeUpdate({ drinkName: "Python Premium Lager", servingSize: "pint", priceGbp: 6.5, observedAt: "2026-07-01T00:00:00.000Z" }),
    ]);

    expect(menu.map((drink) => [drink.name, drink.priceGbp, drink.provenance?.observedAt])).toEqual([
      ["Python Premium Lager", 6.7, "2026-07-02T00:00:00.000Z"],
    ]);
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

  it("lists a drink once when two reads state the same serving at the same price", () => {
    const venueKey = "the test arms|1 test street|51.50000|-0.10000";
    const menu = applyDrinkPriceUpdatesToMenu(venueKey, [], [
      makeUpdate({ drinkName: "0% Mojito", category: "alcohol-free", priceGbp: 11, observedAt: "2026-07-01T00:00:00.000Z" }),
      makeUpdate({ drinkName: "0% Mojito", category: "alcohol-free", priceGbp: 11, observedAt: "2026-07-02T00:00:00.000Z" }),
      makeUpdate({ drinkName: "Lucky Saint", category: "alcohol-free", priceGbp: 5.3, servingSize: "unknown" }),
      makeUpdate({ drinkName: "Lucky Saint", category: "alcohol-free", priceGbp: 6.7, servingSize: "unknown" }),
    ]);

    expect(menu.map((d) => [d.name, d.priceGbp])).toEqual([["0% Mojito", 11], ["Lucky Saint", 5.3], ["Lucky Saint", 6.7]]);
    expect(menu[0]!.provenance?.observedAt).toBe("2026-07-02T00:00:00.000Z");
  });
});

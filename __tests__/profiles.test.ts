
import { describe, it, expect } from "vitest";

import {
  computeBadges,
  nextBadgeProgress,
  profileStats,
  type ProfileDrop,
} from "@/lib/profiles";
import {
  removeSaved,
  upsertSaved,
  isSaved,
  groupByList,
  type SavedPub,
} from "@/lib/savedPubs";
import { defined } from "@/__tests__/helpers/defined";

function drop(overrides: Partial<ProfileDrop> = {}): ProfileDrop {
  return { handle: "someone", priceGbp: 5, venueId: "v1", ...overrides };
}

function saved(overrides: Partial<SavedPub> = {}): SavedPub {
  return {
    venueId: "v1",
    listType: "Want to Visit",
    savedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("profileStats", () => {
  it("ignores null / non-finite / non-positive prices when finding the cheapest", () => {
    const stats = profileStats([
      drop({ priceGbp: null }),
      drop({ priceGbp: undefined }),
      drop({ priceGbp: 0 }),
      drop({ priceGbp: 7 }),
    ]);
    // Four drops logged, but only £7 is a real price.
    expect(stats.pintsLogged).toBe(4);
    expect(stats.cheapestPintGbp).toBe(7);
  });

  it("counts and prices only pints: a half, a bottle or a cider pint never supplies the cheapest pint", () => {
    const drops = [
      drop({ priceGbp: 5.4, measure: "pint", drink: "Lager" }),
      drop({ priceGbp: 3.1, measure: "half", drink: "Lager" }),
      drop({ priceGbp: 4.2, measure: "bottle", drink: "Lager" }),
      drop({ priceGbp: 3.5, measure: "pint", drink: "Strongbow" }),
    ];
    const stats = profileStats(drops);
    expect(stats.pintsLogged).toBe(2);
    expect(stats.cheapestPintGbp).toBe(5.4);
    expect(computeBadges(drops, stats).find((b) => b.id === "cheap-legend")?.earned).toBe(false);
  });

  it("returns null cheapest when no drop has a price", () => {
    const stats = profileStats([drop({ priceGbp: null }), drop({ priceGbp: null })]);
    expect(stats.cheapestPintGbp).toBeNull();
  });
});

describe("computeBadges", () => {
  // Small helper: earned badge ids for a given drop list (crawls default 0).

  // Regular and Local Legend count priced pub visits from midnight in London on
  // 25 December 2026. A badge earned on the old pint count is kept.
  const NEW = "2026-12-25T00:00:00.000Z";
  const visits = (count: number, createdAt: string, overrides: Partial<ProfileDrop> = {}) =>
    Array.from({ length: count }, (_, i) => drop({ venueId: `v${i}`, createdAt, ...overrides }));
  const rounds = (count: number, createdAt: string, overrides: Partial<ProfileDrop> = {}) =>
    Array.from({ length: count }, () => drop({ createdAt, ...overrides }));
  const ladder = (drops: ProfileDrop[]) => {
    const stats = profileStats(drops);
    const badge = (id: string) => defined(computeBadges(drops, stats).find((entry) => entry.id === id));
    const quest = (id: string) => nextBadgeProgress(drops, stats).find((entry) => entry.badge.id === id);
    return { regular: badge("regular"), legend: badge("local-legend"), quest };
  };

  it("counts one priced visit per pub per London day, for any drink, and never the rounds", () => {
    const drops = [
      ...rounds(100, NEW),
      drop({ createdAt: NEW, drink: "Lime and soda", measure: "other", venueId: "soda" }),
      drop({ createdAt: NEW, priceGbp: null, menuPrices: [{ name: "Cola", pricePence: 250 }], venueId: "menu" }),
      ...visits(40, NEW, { priceGbp: null }),
      // 23:30 and 00:30 in British Summer Time are two London days, one UTC day.
      drop({ createdAt: "2027-07-01T22:30:00Z" }),
      drop({ createdAt: "2027-07-01T23:30:00Z" }),
    ];
    expect(ladder(drops).quest("regular")).toMatchObject({ current: 5, label: "5 of 25 priced pub visits to Regular" });
  });
});

describe("upsertSaved / removeSaved — (venueId,listType) uniqueness", () => {
  it("never duplicates the same (venueId,listType) — re-save replaces in place", () => {
    const first = upsertSaved([], saved({ note: "old" }));
    const second = upsertSaved(first, saved({ note: "new", savedAt: "2026-02-02T00:00:00.000Z" }));
    expect(second).toHaveLength(1);
    expect(defined(second[0]).note).toBe("new");
    expect(defined(second[0]).savedAt).toBe("2026-02-02T00:00:00.000Z");
  });

  it("removeSaved deletes only the matching (venueId,listType)", () => {
    let list = upsertSaved([], saved({ listType: "Want to Visit" }));
    list = upsertSaved(list, saved({ listType: "Cheap Pint" }));
    list = removeSaved(list, "v1", "Want to Visit");
    expect(list).toHaveLength(1);
    expect(isSaved(list, "v1", "Want to Visit")).toBe(false);
    expect(isSaved(list, "v1", "Cheap Pint")).toBe(true);
  });
});

describe("groupByList", () => {
  it("groups by list type and sorts newest-first within a group", () => {
    const groups = groupByList([
      saved({ venueId: "a", listType: "Cheap Pint", savedAt: "2026-01-01T00:00:00.000Z" }),
      saved({ venueId: "b", listType: "Cheap Pint", savedAt: "2026-03-01T00:00:00.000Z" }),
      saved({ venueId: "c", listType: "Historic", savedAt: "2026-02-01T00:00:00.000Z" }),
    ]);
    expect(Object.keys(groups).sort()).toEqual(["Cheap Pint", "Historic"]);
    expect(groups["Cheap Pint"]!.map((p) => p.venueId)).toEqual(["b", "a"]);
    expect(groups["Historic"]).toHaveLength(1);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CommunityPrice, RecordedPriceFields } from "@/lib/communityPrice";
import type { SummaryDrop } from "@/lib/venues";

const drops = { rows: [] as SummaryDrop[], fails: false };

vi.mock("@/lib/pintDropsStore", () => ({
  pintDropsStore: () => ({
    listVisible: async () => {
      if (drops.fails) throw new Error("down");
      return drops.rows;
    },
  }),
}));

import { palCommunityPrices } from "@/lib/ask/palCommunityPrices.server";

const NOW = Date.parse("2026-08-15T20:30:00.000Z");

const accountPint: CommunityPrice = {
  venueId: "v1",
  drinkCategory: "beer",
  priceGbp: 3.5,
  submittedAt: NOW - 60_000,
  source: "community",
  corroborations: 1,
  accountVerified: true,
};

function pintDrop(authorityKey: string): SummaryDrop {
  return {
    drink: "Lager",
    priceGbp: 5,
    passedDownNote: "",
    provenance: "contributor",
    createdAt: new Date(NOW - 120_000).toISOString(),
    handle: authorityKey,
    authorityKey,
  };
}

async function shown(venue: Partial<RecordedPriceFields>, prices: CommunityPrice[] = [accountPint]) {
  const rows = await palCommunityPrices(prices, { id: "v1", cheapestPrice: null, ...venue }, { pintOnly: true, cityId: "london", now: NOW });
  return rows.map((row) => row.priceGbp);
}

beforeEach(() => {
  drops.rows = [];
  drops.fails = false;
});

// Captain decision: one account report sets the pint only at a pub with no
// recorded or listed price, and Pal states the figure the map paints.
describe("palCommunityPrices", () => {
  it("states a lone account pint at a pub known to have only an estimate", async () => {
    expect(await shown({ hasRecordedPrice: false })).toEqual([3.5]);
  });

  it("withholds it when the bundle read is unknown or records a pint", async () => {
    expect(await shown({})).toEqual([]);
    expect(await shown({ hasRecordedPrice: true })).toEqual([]);
  });

  it("withholds it behind a listed price or fair-pint evidence", async () => {
    expect(await shown({ hasRecordedPrice: false, priceSource: "Published menu" })).toEqual([]);
    expect(await shown({ hasRecordedPrice: false, fairPint: [1, 2, 3] })).toEqual([]);
  });

  it("states the Pint Drop the map paints in its place, and withholds both when drops cannot be read", async () => {
    drops.rows = [pintDrop("key-a"), pintDrop("key-b")];
    expect(await shown({ hasRecordedPrice: false })).toEqual([5]);
    expect(await shown({ cheapestPrice: 6.15, priceSource: "Published menu" }, [])).toEqual([5]);
    drops.rows = [];
    drops.fails = true;
    expect(await shown({ hasRecordedPrice: false })).toEqual([]);
  });

  it("still states it beside a lone Pint Drop that has not earned the map", async () => {
    drops.rows = [pintDrop("key-a")];
    expect(await shown({ hasRecordedPrice: false })).toEqual([3.5]);
  });

  it("states a corroborated pint whatever the pub holds", async () => {
    expect(await shown({ cheapestPrice: 5, priceSource: "Published menu" }, [{ ...accountPint, corroborations: 2 }])).toEqual([3.5]);
  });
});

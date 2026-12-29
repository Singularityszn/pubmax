import { expect, it, vi } from "vitest";
import { untimedBranchOffers } from "@/lib/branchSpecialOffers";
import { offerPackOf } from "@/lib/offerPackAddress";
import { publishedOffers } from "@/lib/publishedOffers";
import { offerPacks, offerVenueIds } from "@/lib/publishedOfferPacks";

it("publishes each listed pub's own record, unchanged, in the pack the map sheet asks for", () => {
  const packs = offerPacks();
  expect(packs.flatMap((pack) => Object.keys(pack)).sort()).toEqual([...offerVenueIds].sort());
  for (const [index, pack] of packs.entries()) {
    // A value JSON drops or rewrites would reach the sheet changed.
    expect(JSON.parse(JSON.stringify(pack))).toStrictEqual(pack);
    for (const [venueId, deals] of Object.entries(pack)) {
      expect(offerPackOf(venueId)).toBe(index);
      expect(deals).toEqual({
        pub: publishedOffers.find((offer) => offer.venueId === venueId),
        branch: untimedBranchOffers(venueId),
      });
    }
  }
});

it("builds the packs in a production build that has no deploy revision yet", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SW_VERSION", "");
  vi.resetModules();
  try {
    const built = await import("@/lib/publishedOfferPacks");
    expect(built.offerPacks()).toStrictEqual(offerPacks());
  } finally {
    vi.unstubAllEnvs();
  }
});

it("only marks timed drink offers live, including overnight, until expiry or an excluded day", async () => {
  const { mapDrinkDeals } = await import("@/lib/mapDrinkDeals");
  const pub = {
    ...publishedOffers[0]!, title: "Two cocktails for £12", checkedAt: "2026-12-12", endDate: undefined,
    windows: [{ days: [2], start: "21:00", end: "01:00" }],
    exceptions: {}, dayDeals: [{ days: [2], title: "£3 pints" }],
  };
  const at = (when: string, overrides = {}) => mapDrinkDeals([{ ...pub, ...overrides }], Date.parse(when + "Z"));
  expect(at("2026-12-29T20:59").live).toHaveLength(0);
  expect(at("2026-12-29T20:59").upcoming[0]?.title).toBe(pub.title);
  expect(at("2026-12-29T21:00").live).toHaveLength(1);
  expect(at("2026-12-30T00:59").live).toHaveLength(1);
  expect(at("2026-12-30T01:00").live).toHaveLength(0);
  expect(at("2026-12-30T00:01", { exceptions: { "2026-12-30": [] } }).live).toHaveLength(0);
  expect(at("2026-12-29T21:30", { checkedAt: "2026-09-15" }).live).toHaveLength(0);
  expect(at("2026-12-29T21:30", { title: "Two pizzas for £10" }).live).toHaveLength(0);
});

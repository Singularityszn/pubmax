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

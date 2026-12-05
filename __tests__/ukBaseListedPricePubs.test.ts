import { describe, expect, it } from "vitest";

import { parseUkBaseShard, ukBasePubsForDrawableVenues, ukBasePubsToGeoJSON } from "@/lib/ukBasePubs";
import { ukBaseListedPintsMatchShard } from "@/lib/ukBaseListedPrice.mjs";

describe("listed prices on UK base pubs", () => {
  it("paints a listed pint on its own base pin, however old", () => {
    const observedAt = new Date(Date.now() - 86_400_000).toISOString();
    const pubs = parseUkBaseShard({
      pubs: [["n42", "The Anchor", "", 49.9, -6.3, ""], ["n43", "The Bell", "", 49.91, -6.3, ""]],
      listedPints: { n42: [535, observedAt], n43: [475, "2024-01-01"] },
    });
    const [feature, old] = ukBasePubsToGeoJSON(pubs).features;
    expect(feature?.properties).toMatchObject({ listedPriceGbp: 5.35, listedPriceLabel: "£5.35" });
    expect(old?.properties).toMatchObject({ listedPriceGbp: 4.75, listedPriceLabel: "£4.75" });
    expect(ukBasePubsForDrawableVenues(pubs, new Set(), 5).map((pub) => pub.id)).toEqual(["venue-uk-n43"]);
  });
  it("validates the listed pint the parser paints on an unnamed base pub", () => {
    const observedAt = new Date(Date.now() - 86_400_000).toISOString();
    const shard = {
      pubs: [["w254807250", "", "", 53.4, -3.0, "venue-liv-1ogjkah"]],
      listedPints: { w254807250: [520, observedAt] },
    };
    expect(parseUkBaseShard(shard)[0]).toMatchObject({ unnamed: true, listedPint: [520, observedAt] });
    expect(ukBaseListedPintsMatchShard(shard.listedPints, shard.pubs)).toBe(true);
    expect(ukBaseListedPintsMatchShard({ n99: [520, observedAt] }, shard.pubs)).toBe(false);
  });
});

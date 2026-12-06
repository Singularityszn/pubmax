import { describe, expect, it } from "vitest";

import { TONIGHT_GOING_MIN_PUBS, tonightGoing } from "@/lib/tonightGoing";

const pubs = new Map(Array.from({ length: 12 }, (_, index) => [`v${index}`, { name: `Pub ${index}`, area: "Soho", priceGbp: 5 }]));

/** `count` drinkers at pub `index`, each logging once. */
function logs(index: number, count: number) {
  return Array.from({ length: count }, (_, who) => ({ venueId: `v${index}`, drinker: `drinker${who}` }));
}

describe("tonightGoing", () => {
  it("ranks pubs by distinct drinkers, busiest first and fewest first", () => {
    const rows = Array.from({ length: TONIGHT_GOING_MIN_PUBS }, (_, index) => logs(index, index + 1)).flat();
    // One drinker logging three times at one pub is still one drinker.
    rows.push({ venueId: "v0", drinker: "drinker0" }, { venueId: "v0", drinker: "drinker0" });
    const going = tonightGoing(rows, pubs);
    expect(going?.busy.map((pub) => [pub.venueId, pub.drinkers])).toEqual([["v9", 10], ["v8", 9], ["v7", 8], ["v6", 7], ["v5", 6]]);
    expect(going?.quiet.map((pub) => [pub.venueId, pub.drinkers])).toEqual([["v0", 1], ["v1", 2], ["v2", 3], ["v3", 4], ["v4", 5]]);
  });

  it("says nothing when too few pubs have a drinker on record, and never counts a pub it cannot name", () => {
    const thin = Array.from({ length: TONIGHT_GOING_MIN_PUBS - 1 }, (_, index) => logs(index, 3)).flat();
    expect(tonightGoing([...thin, ...logs(99, 50)], pubs)).toBeNull();
  });
});

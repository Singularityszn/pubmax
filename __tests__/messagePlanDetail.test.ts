import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { messagePlanDetail } from "@/lib/messagePlanDetail";

const member = {
  plan: { id: "plan-1", title: "Covent Garden crawl", startTime: "2026-12-05T19:00:00.000Z" },
  stops: [
    { venueId: "v2", venueName: "The Montagu Pyke", position: 2 },
    { venueId: "v1", venueName: "The Harp", position: 1, listedPint: { pence: 590, sourceUrl: null, sourceLabel: null, observedAt: null } },
  ],
  crew: [
    { id: "c2", name: "Sam", joinedAt: "2026-12-05T18:10:00.000Z" },
    { id: "c1", name: "Karan", joinedAt: "2026-12-05T18:00:00.000Z" },
    { id: "c3", name: "Alex", joinedAt: "2026-12-05T18:20:00.000Z" },
  ],
};

describe("messagePlanDetail", () => {
  it("orders the stops, shows only the prices the plan holds, and names who joined after the host", () => {
    expect(messagePlanDetail(member, ["Karan"])).toEqual({
      title: "Covent Garden crawl",
      stops: [{ name: "The Harp", price: "£5.90", closure: null }, { name: "The Montagu Pyke", price: null, closure: null }],
      perHead: null,
      joined: ["Sam", "Alex"],
    });
  });

  it("adds up a head only when every open stop has a price", () => {
    const priced = { ...member, stops: member.stops.map((stop, index) => ({ ...stop, listedPint: { pence: [315, 590][index] } })) };
    expect(messagePlanDetail(priced, ["Karan"])?.perHead).toBe("£9.05");
    const closed = { venueId: "venue-1fabngq", venueName: "The Kentish Drovers", position: 3, listedPint: { pence: 243 } };
    const coming = { ...priced, plan: { ...member.plan, startTime: new Date(Date.now() + 86_400_000).toISOString() }, stops: [...priced.stops, closed] };
    expect(messagePlanDetail(coming, ["Karan"])).toMatchObject({
      perHead: "£9.05",
      stops: [{}, {}, { name: "The Kentish Drovers", price: null, closure: "Permanently closed" }],
    });
  });

  it("keeps Irish prices in euros and never totals them with pounds", async () => {
    const amount = fc.integer({ min: 1, max: 3000 });
    await fc.assert(fc.property(amount, amount, (first, second) => {
      const stops = [
        { venueId: "venue-ie-n1", venueName: "First", position: 1, listedPint: { pence: first } },
        { venueId: "venue-ie-n2", venueName: "Second", position: 2, listedPint: { pence: second } },
      ];
      expect(messagePlanDetail({ ...member, stops }, [])?.perHead).toBe(`€${((first + second) / 100).toFixed(2)}`);
      stops[1]!.venueId = "venue-uk-n2";
      expect(messagePlanDetail({ ...member, stops }, [])).toMatchObject({
        stops: [{ price: `€${(first / 100).toFixed(2)}` }, { price: `£${(second / 100).toFixed(2)}` }],
        perHead: null,
      });
    }));
  });

  it("gives nothing for the anonymous preview a non-member reads", () => {
    expect(messagePlanDetail({ visibility: "preview", hostDisplayName: "Karan", stopCount: 3 }, ["Karan"])).toBeNull();
  });

  it("names who is in, leaving out the reader", () => {
    expect(messagePlanDetail(member, ["karan", "SAM"])?.joined).toEqual(["Alex"]);
  });
});

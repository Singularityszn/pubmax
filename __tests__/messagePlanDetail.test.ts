import { describe, expect, it } from "vitest";

import { messagePlanDetail, planJoinedLine } from "@/lib/messagePlanDetail";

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

  it("gives nothing for the anonymous preview a non-member reads", () => {
    expect(messagePlanDetail({ visibility: "preview", hostDisplayName: "Karan", stopCount: 3 }, ["Karan"])).toBeNull();
  });

  it("names who is in on one line, leaving out the reader", () => {
    expect(messagePlanDetail(member, ["karan", "SAM"])?.joined).toEqual(["Alex"]);
    expect(planJoinedLine([])).toBeNull();
    expect(planJoinedLine(["Sam"])).toBe("Sam is in");
    expect(planJoinedLine(["Sam", "Alex"])).toBe("Sam and Alex are in");
    expect(planJoinedLine(["Sam", "Alex", "Jo", "Kit"])).toBe("Sam, Alex and 2 more are in");
  });
});

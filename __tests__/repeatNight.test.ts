import { describe, expect, it } from "vitest";

import { repeatNightPlanBody, repeatNightPub, repeatPubArea, sameTimeNextWeek } from "@/lib/repeatNight";

const at = (iso: string) => Date.parse(iso);

describe("same time next week", () => {
  it.each([
    ["an ordinary week", "2027-01-05T20:00:00Z", "2027-01-06T09:00:00Z", "2027-01-12T20:00:00.000Z"],
    ["the clocks going forward", "2027-03-23T20:00:00Z", "2027-03-24T09:00:00Z", "2027-03-30T19:00:00.000Z"],
    ["the clocks going back", "2027-10-26T19:00:00Z", "2027-10-27T09:00:00Z", "2027-11-02T20:00:00.000Z"],
    ["a night weeks ago", "2027-01-05T20:00:00Z", "2027-02-10T09:00:00Z", "2027-02-16T20:00:00.000Z"],
    ["one hour before it comes round", "2027-01-05T20:00:00Z", "2027-01-12T19:00:00Z", "2027-01-12T20:00:00.000Z"],
    ["the moment it has gone", "2027-01-05T20:00:00Z", "2027-01-12T20:00:00Z", "2027-01-19T20:00:00.000Z"],
    ["an hour the clocks skip", "2027-03-21T01:30:00Z", "2027-03-22T09:00:00Z", "2027-03-28T01:30:00.000Z"],
  ])("keeps the London clock over %s", (_, start, now, next) => {
    expect(sameTimeNextWeek(start, at(now))).toBe(next);
  });

  it("offers one listed pub and never a crawl or an unplannable pub", () => {
    const alexandra = { venueId: "venue-yhodj6", venueName: "The Alexandra" };
    expect(repeatNightPub([alexandra])?.name).toBe("The Alexandra");
    const dublin = { venueId: "venue-ie-w294962764", venueName: "The Temple Bar" };
    expect(repeatNightPub([dublin])?.name).toBe("The Temple Bar");
    expect(repeatPubArea(dublin.venueId, "Temple Bar, Dublin")).toBe("Temple Bar, Dublin");
    expect(repeatNightPub([{ ...dublin, venueId: "venue-ie-no-such-id" }])).toBeNull();
    expect(repeatNightPub([alexandra, { venueId: "venue-e7wfn7", venueName: "The Coach & Horses" }])).toBeNull();
    expect(repeatNightPub([{ venueId: "place:1", venueName: "A corner" }])).toBeNull();
  });

  it("starts a plan with the host alone", () => {
    const body = repeatNightPlanBody({
      pub: { venueId: "venue-yhodj6", name: "The Alexandra", area: "" }, startIso: "2027-01-12T20:00:00.000Z", hostName: "Jo",
    });
    expect(body).toMatchObject({ creatorName: "Jo", startTime: "2027-01-12T20:00:00.000Z", cityId: "london" });
    expect(JSON.stringify(body)).not.toMatch(/crew|note|invite/i);
  });
});

it("preserves every selected stop and refuses a partial repeat", () => {
  const pub = { venueId: "venue-yhodj6", name: "The Alexandra", area: "" };
  const next = { venueId: "venue-e7wfn7", name: "The Coach & Horses", area: "" };
  const input = { pub, more: [next], startIso: "2027-01-12T20:00:00.000Z", hostName: "Jo" };
  expect(repeatNightPlanBody(input)?.stops).toEqual([
    { venueId: pub.venueId, venueName: pub.name }, { venueId: next.venueId, venueName: next.name },
  ]);
  expect(repeatNightPlanBody({ ...input, more: [pub] })).toBeNull();
});

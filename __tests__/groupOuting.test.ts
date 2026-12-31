import { describe, expect, it } from "vitest";
import { commonStart, groupAvailability, groupNightView } from "@/lib/groupNightView";
import { freeMatches } from "@/lib/friendAvailability";
import { groupPassport, groupNightTotals, repeatedGroupWeeks, repeatGroupPlan, timeBallot, chooseTime } from "@/lib/groupOuting";

const group = { id: "friday", kind: "group", handles: ["alder", "taylor", "brook"], title: "Friday" } as const;
const left = { ...group, handles: ["alder", "taylor"] };
const now = new Date("2026-12-28T09:00:00Z");
const old = {
  plan: { id: "last", startTime: "2026-12-20T19:00:00Z", status: "completed" as const, note: "Private" },
  stops: [{ position: 1, venueId: "venue-a", venueName: "A" }, { position: 2, venueId: "venue-b", venueName: "B" }],
  crew: ["brook"],
};
const people = ["taylor", "brook", "TAYLOR", "alder"];
const options = ["2026-12-30T23:45", "2026-12-31T00:15"];
const first = { id: "p1", groupId: "friday", accepted: true, committed: true, completed: true, consented: true, startedAt: Date.parse("2026-12-27T21:00:00Z") };
const second = { ...first, id: "p2", startedAt: Date.parse("2027-01-02T21:00:00Z") };

describe("repeat an outing with a group chat", () => {
  it("keeps chat membership and a specific night's selection independent", () => {
    expect(groupNightView(group, "alder", [])?.invitees).toEqual([]);
    expect(groupNightView(left, "alder", people)).toEqual({ groupId: "friday", invitees: ["taylor"] });
    expect(groupNightView(left, "brook", people)).toBeNull();
    expect(groupNightView({ ...group, kind: "direct" }, "alder", people)).toBeNull();
  });

  it("asks for a replacement and copies only current stops into the new draft", () => {
    const pubs = new Map([["venue-a", "A today"]]);
    expect(repeatGroupPlan(old, options[0]!, now, pubs)).toEqual({ kind: "replace", positions: [2] });
    pubs.set("venue-b", "B");
    expect(repeatGroupPlan(old, options[0]!, now, pubs)).toEqual({
      kind: "draft", startTime: "2026-12-30T23:45:00.000Z",
      stops: [{ venueId: "venue-a", venueName: "A today" }, { venueId: "venue-b", venueName: "B" }],
    });
    expect(repeatGroupPlan(old, "2026-12-20T19:00", now, pubs).kind).toBe("unavailable");
  });

  it("replaces a vote, drops former members and closes without claiming attendance", () => {
    const poll = timeBallot(group, "alder", people, options, now)!;
    const voted = chooseTime(poll, group, "taylor", 0, now);
    const changed = chooseTime(voted, group, "taylor", 1, now);
    const other = chooseTime(changed, group, "brook", 0, now);
    expect(chooseTime(other, left, "taylor", 0, now, true)).toBe(other);
    const final = chooseTime(other, left, "alder", 1, now, true);
    expect(final).toEqual({ kind: "confirmed", groupId: "friday", startTime: "2026-12-31T00:15:00.000Z", reconfirm: ["taylor"] });
    expect(chooseTime(final, left, "taylor", 0, now)).toBe(final);
    expect(timeBallot(group, "alder", [], [options[0]!, options[0]!], now)).toBeNull();
  });

  it("requires a confirmed second participant and consecutive group weeks", () => {
    expect(repeatedGroupWeeks([second, first, second, { ...first, groupId: "other", id: "p3" }])).toBe(1);
    for (const field of ["consented", "accepted", "committed", "completed"]) {
      expect(repeatedGroupWeeks([first, { ...second, [field]: false }])).toBe(0);
    }
    expect(repeatedGroupWeeks([first, { ...second, groupId: "another" }])).toBe(0);
  });
});

it("does not equate missing identity or consent with zero repeat outings", () => {
  expect(repeatedGroupWeeks([{ ...first, groupId: "" }])).toBeNull();
  expect(repeatedGroupWeeks([{ ...first, consented: false }])).toBeNull();
  expect(repeatedGroupWeeks([])).toBeNull();
  const twoChats = [first, second, { ...second, groupId: "other" }];
  expect(repeatedGroupWeeks(twoChats)).toBeNull();
  expect(groupNightTotals(twoChats.reverse(), "friday")).toBeNull();
  expect(groupNightTotals(twoChats, "other")).toBeNull();
});

it("counts distinct local dates in one chat, independently of a shared host", () => {
  const retry = { ...second, id: "retry" };
  const other = { ...second, groupId: "saturday", id: "other" };
  expect(groupNightTotals([first, second, second, retry, other], "friday")).toEqual({ dates: 2, consecutive: 1 });
  expect(groupNightTotals([first, second, other], "saturday")).toEqual({ dates: 1, consecutive: 0 });
  expect(groupNightTotals([first, { ...second, committed: false }, { ...retry, completed: false }], "friday"))
    .toEqual({ dates: 1, consecutive: 0 });
  expect(groupNightTotals([first, { ...second, consented: false }], "saturday")).toBeNull();
});

it("gives a group one stamp per London date only for a confirmed arrival in its own finished plan", () => {
  const stamp = { ...first, arrival: { venueId: "a", venueName: "The Angel" } };
  expect(groupPassport([
    stamp, { ...stamp, id: "copy" }, { ...stamp, ...second, arrival: null },
    { ...stamp, ...second, groupId: "elsewhere" }, { ...stamp, ...second, consented: false },
    { ...stamp, ...second, completed: false }, { ...stamp, ...second, committed: false },
  ], "friday")).toEqual([stamp]);
});

it("keeps the group date inside the current chat and the two people's chosen audiences", () => {
  const free = { days: ["2027-01-01"], areaSlug: null, revision: "a" };
  const board = {
    status: "ready" as const, viewer: "alder", today: "2026-12-31",
    mine: { ...free, audience: ["taylor", "other"] },
    friends: ["taylor", "brook", "other"].map(handle => ({ handle, free })),
  };
  const visible = groupAvailability(board, group);
  expect(visible?.friends.map(row => row.handle)).toEqual(["taylor"]);
  expect(freeMatches(visible!)[0]?.friends.map(row => row.handle)).toEqual(["taylor"]);
  expect(visible?.mine?.audience).toEqual(["taylor"]);
  const near = { id: "a", people: new Set(["alder", "taylor"]) };
  const far = { id: "b", people: new Set(["alder", "other", "brook"]) };
  const attending = freeMatches(visible!)[0]!.friends;
  expect(commonStart(board.viewer, attending, [far, near])).toBe(near);
  expect(commonStart(board.viewer, attending, [far])).toBeUndefined();
  expect(commonStart(board.viewer, [], [near])).toBeUndefined();
  expect(commonStart(board.viewer, attending, [{ ...near, people: new Set(["taylor"]) }])).toBeUndefined();
  expect(commonStart(board.viewer, attending, [near, { ...near, id: "c" }])).toBeUndefined();
  expect(commonStart(board.viewer, [...attending, { handle: "brook" }], [near])).toBeUndefined();
  expect(groupAvailability(board, { ...group, handles: ["taylor", "brook"] })).toBeNull();
  expect(groupAvailability({ ...board, mine: null }, group)).toBeNull();
  expect(groupAvailability(board, { ...group, kind: "direct" })).toBeNull();
});

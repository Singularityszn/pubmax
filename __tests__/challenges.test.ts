// The challenge rules (lib/challenges.ts): which pubs a named challenge takes,
// which month is the challenge of the month, and when a finish is doubled.

import { describe, expect, it } from "vitest";

import {
  buildChallengeSet,
  challengeProgress,
  namePlate,
  type ChallengeSet,
} from "@/lib/challenges";

describe("namePlate", () => {
  it.each([
    ["Red Lion & Sun", "red lion and sun"],
    ["The Red Lion & Pineapple - JD Wetherspoon", "red lion and pineapple"],
    ["The Ship Aground", "ship aground"],
    ["Ship and Shovell", "ship and shovell"],
    ["Fellowship Inn", "fellowship"],
  ])("keeps %s a different pub", (name, plate) => {
    expect(namePlate(name)).toBe(plate);
  });
});

describe("buildChallengeSet", () => {
  it("uses the nearest pub within 150 metres of a stored street address", () => {
    const board = buildChallengeSet([
      { id: "address", name: "Restaurant", kind: "restaurant", borough: "Westminster", searchText: "restaurant 1 pall mall london", lat: 51.506, lng: -0.135 },
      { id: "near", name: "Near Pub", borough: "Westminster", lat: 51.5061, lng: -0.135 },
      { id: "further", name: "Further Pub", borough: "Westminster", lat: 51.507, lng: -0.135 },
      { id: "far-address", name: "Other Restaurant", kind: "restaurant", borough: "Westminster", searchText: "other restaurant 1 vine street london", lat: 51.51, lng: -0.14 },
    ]).get("monopoly");
    expect(board).toEqual([{ label: "Pall Mall: Near Pub", venueIds: ["near"], mapVenueId: "near" }]);
  });
});

describe("challengeProgress", () => {
  const set: ChallengeSet = new Map([
    [
      "red-lion",
      [
        { label: "Red Lion A", venueIds: ["a"], mapVenueId: "a" },
        { label: "Red Lion B", venueIds: ["b"], mapVenueId: "b" },
      ],
    ],
    [
      "every-district",
      [
        { label: "E1", venueIds: ["e1a", "e1b"] },
        { label: "N1", venueIds: ["n1"] },
      ],
    ],
  ]);
  const months: Record<string, string | null> = {
    a: "2026-06",
    b: "2026-07",
    e1a: "2026-10",
    e1b: null,
    n1: "2026-10",
  };
  const month = (venueId: string) => months[venueId] ? `${months[venueId]}-01T19:00:00.000Z` : null;
  const progress = (visited: string[]) =>
    Object.fromEntries(challengeProgress(set, new Set(visited), month).map((entry) => [entry.id, entry]));

  it("counts targets done and lists what is left", () => {
    const red = progress(["a"])["red-lion"];
    expect(red).toMatchObject({ done: 1, total: 2, finished: false, doubled: false });
    expect(red?.left).toEqual([{ label: "Red Lion B", venueId: "b" }]);
  });

  it("doubles a challenge finished inside its own month", () => {
    expect(progress(["a", "b"])["red-lion"]).toMatchObject({
      finished: true, doubled: true, finishedAt: "2026-07-01T19:00:00.000Z",
    });
  });

  it("does not double when a pub that may have finished it has no known month", () => {
    expect(progress(["e1a", "e1b", "n1"])["every-district"]).toMatchObject({ finished: true, doubled: false });
    expect(progress(["e1a", "n1"])["every-district"]).toMatchObject({ finished: true, doubled: true });
  });
});

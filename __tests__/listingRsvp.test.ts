import { describe, expect, it } from "vitest";
import { listingGoingLine, transitionListingRsvp, type ListingRsvpSummary } from "@/lib/listingRsvp";

const summary: ListingRsvpSummary = {
  occurrence: { listingId: "night", venueId: "pub", startsDate: "2026-12-10" },
  status: null, goingCount: 0, matesGoing: [],
};

describe("a listing answer keeps the server's last confirmed selection", () => {
  it.each([null, "maybe", "going"] as const)("restores %s after a failed change", (status) => {
    const confirmed = { ...summary, status };
    const pending = transitionListingRsvp({ phase: "ready", summary: confirmed }, { type: "save", status: "going" });
    expect(pending).toEqual({ phase: "saving", summary: confirmed, pendingStatus: "going" });
    expect(transitionListingRsvp(pending, { type: "failed", message: "Try again." }))
      .toEqual({ phase: "failed", summary: confirmed, message: "Try again." });
  });
});

describe("the going line includes the viewer once", () => {
  it.each([
    [0, null, [], null],
    [1, null, ["riley"], "riley is going"],
    [2, null, ["riley"], "riley and 1 more going"],
    [5, "maybe", ["riley", "sam"], "riley, sam and 3 more going"],
    [2, null, [], "2 going"],
    [2, "going", [], "You and 1 more going"],
    [2, "going", ["riley"], "You and riley are going"],
    [4, "going", ["riley"], "You, riley and 2 more going"],
    [1, "going", [], "You are going"],
  ] as const)("formats %s / %s / %s", (goingCount, status, matesGoing, expected) => {
    expect(listingGoingLine({ ...summary, goingCount, status, matesGoing: [...matesGoing] })).toBe(expected);
  });
});

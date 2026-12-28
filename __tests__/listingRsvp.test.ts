import { describe, expect, it } from "vitest";
import { listingGoingLine, listingReplyLine, transitionListingRsvp, type ListingRsvpSummary } from "@/lib/listingRsvp";

const summary: ListingRsvpSummary = {
  occurrence: { listingId: "night", venueId: "pub", startsDate: "2026-12-10" },
  status: null, goingCount: 0, matesGoing: [],
};

describe("a listing answer keeps the server's last confirmed selection", () => {
  it.each([null, "maybe", "going"] as const)("restores %s after a failed change", (status) => {
    const confirmed = { ...summary, status };
    const pending = transitionListingRsvp({ phase: "ready", summary: confirmed }, { type: "save", status: "going" });
    expect(pending).toEqual({ phase: "saving", summary: confirmed, pendingStatus: "going" });
    expect(listingReplyLine(pending)).toBe("Saving your event reply…");
    const failed = transitionListingRsvp(pending, { type: "failed", message: "Try again." });
    expect(failed).toEqual({ phase: "failed", summary: confirmed, message: "Try again." });
    expect(listingReplyLine(failed)).toBeNull();
  });
});

it("keeps a Maybe reply separate from friends who are going", () => {
  const reply = { ...summary, status: "maybe" as const, goingCount: 1, matesGoing: ["riley"] };
  expect(listingReplyLine({ phase: "ready", summary: reply })).toBe("You chose Maybe. riley is going");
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

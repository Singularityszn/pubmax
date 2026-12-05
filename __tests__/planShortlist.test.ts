import { afterEach, describe, expect, it, vi } from "vitest";

import { shortlistOptionView, shortlistView, type PlanShortlist, type ShortlistOption } from "@/lib/planShortlist";

const option: ShortlistOption = {
  venueId: "pub-a", venueName: "Pub A", lat: 51.5, lng: -0.1,
  listedPint: {
    priceGbp: 5, pintName: "Lager", observedOn: "2026-01-01",
    publisher: { label: "Pub menu", url: "https://example.com/menu" },
  },
  reasons: ["In the Bank search area", "Listed pint meets the per-pint limit"],
};

afterEach(() => vi.useRealTimers());

describe("shortlist prices", () => {
  it("keeps an old listed pint and its comparison without changing the saved record", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2029-07-01T00:00:00Z"));
    const saved: PlanShortlist = {
      options: [structuredClone(option)], expiresAt: "2029-07-06T00:00:00Z", votes: { voter: "pub-a" }, confirmed: null,
    };
    const view = shortlistView(saved, "voter");
    expect(view.options[0]?.listedPint?.priceGbp).toBe(5);
    expect(view.options[0]?.reasons).toEqual(option.reasons);
    expect(view.counts).toEqual({ "pub-a": 1 });
    expect(view.myVote).toBe("pub-a");
  });

  it("removes a pint with no publisher and its comparison", () => {
    const candidate = { ...option, listedPint: { ...option.listedPint!, publisher: null } };
    const view = shortlistOptionView(candidate);
    expect(view.listedPint).toBeNull();
    expect(view.reasons).toEqual(["In the Bank search area", "No current listed pint to check against the limit"]);
  });
});

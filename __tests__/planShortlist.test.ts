import { afterEach, describe, expect, it, vi } from "vitest";

import { shortlistOptionView, type ShortlistOption } from "@/lib/planShortlist";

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
  it("removes a pint with no publisher and its comparison", () => {
    const candidate = { ...option, listedPint: { ...option.listedPint!, publisher: null } };
    const view = shortlistOptionView(candidate);
    expect(view.listedPint).toBeNull();
    expect(view.reasons).toEqual(["In the Bank search area", "No current listed pint to check against the limit"]);
  });
});

import { describe, expect, it } from "vitest";

import {
  isWantedPromotable,
  wantedLinkHost,
  wantedLinkHref,
} from "@/lib/wanted";

describe("Wanted public-list eligibility", () => {
  const resolved = {
    id: "wanted-1",
    ownerActor: "profile:11111111-1111-1111-1111-111111111111",
    venueKind: "curated" as const,
    venueId: "venue-1",
    venueName: "The Dove",
    sourceUrl: "",
    sourcePlatform: "none" as const,
    note: "",
    rawPaste: "The Dove",
    status: "open" as const,
    createdAt: "2026-08-24T09:00:00.000Z",
    fulfilledAt: null,
    promotedListType: null,
    promotedAt: null,
  };

  it("allows only open resolved Venue Dataset Wanteds", () => {
    expect(isWantedPromotable(resolved)).toBe(true);
    expect(isWantedPromotable({ ...resolved, venueKind: "pending", venueId: "" }))
      .toBe(false);
    expect(isWantedPromotable({ ...resolved, venueKind: "uk_base" })).toBe(false);
    expect(isWantedPromotable({ ...resolved, status: "fulfilled" })).toBe(false);
    expect(isWantedPromotable({ ...resolved, promotedListType: "Want to Visit" }))
      .toBe(false);
  });
});

describe("wantedLinkHref", () => {
  it.each([
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "ftp://example.com/pub",
    "https://user:pass@evil.example/phish",
    "not a url",
    "",
    "   ",
  ])("does not open %j", (value) => {
    expect(wantedLinkHref(value)).toBeNull();
    expect(wantedLinkHost(value)).toBe("");
  });
});

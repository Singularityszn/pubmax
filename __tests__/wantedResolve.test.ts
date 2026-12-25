import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/venueIndex", () => ({
  getVenueIndex: async () =>
    new Map([
      [
        "venue-dove",
        {
          id: "venue-dove",
          name: "The Dove",
          borough: "Hammersmith",
          lat: 51.49,
          lng: -0.23,
        },
      ],
      [
        "venue-churchill",
        {
          id: "venue-churchill",
          name: "The Churchill Arms",
          borough: "Kensington",
          lat: 51.5,
          lng: -0.19,
        },
      ],
    ]),
}));

import { __setUkNationalPubSearchIndexForTests } from "@/lib/ukNationalPubSearch.server";
import { resolveWantedPaste } from "@/lib/wantedResolve.server";

beforeEach(() => {
  __setUkNationalPubSearchIndexForTests({
    pubs: [
      ["n111", "The Village Arms", "Somewhere, UK", 51.2, -1.1],
      ["n222", "Dove Cottage Inn", "Elsewhere, UK", 52.1, -0.5],
    ],
  });
});

afterEach(() => {
  __setUkNationalPubSearchIndexForTests(null);
  vi.restoreAllMocks();
});

describe("resolveWantedPaste", () => {
  it("does not invent candidates for a bare Instagram URL", async () => {
    const result = await resolveWantedPaste("https://www.instagram.com/reel/abc/");
    expect(result.candidates).toEqual([]);
    expect(result.sourceUrl).toContain("instagram.com");
    expect(result.query).toBe("");
  });
});

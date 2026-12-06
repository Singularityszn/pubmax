import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/venueIndex", () => ({
  lookupCanonicalVenue: async (id: string) => ({
    status: "found",
    canonicalId: id === "venue-old" ? "venue-a" : id,
    venue: { name: id === "venue-b" ? "Other Pub" : "The Venue", kind: "pub" },
    slimVenue: { id: id === "venue-old" ? "venue-a" : id },
  }),
}));

vi.mock("@/lib/venuePintDisplay.server", () => ({
  readVenuePintDisplays: vi.fn(async (venues: readonly { id: string }[]) =>
    new Map(venues.flatMap(({ id }) =>
      id === "venue-a" ? [[id, { priceGbp: 5.6, estimated: true }] as const] : [],
    )),
  ),
}));

import { projectSocialVenueName, projectSocialVenueNames } from "@/lib/socialPostVenue.server";
import type { SocialPostDTO } from "@/lib/socialPosts";
import { readVenuePintDisplays } from "@/lib/venuePintDisplay.server";

const base = {
  id: "post-a",
  kind: "standard",
  visibility: "public",
  body: "At the Venue",
  area: null,
  venueId: "venue-a",
  venueName: null,
  venueProjected: true,
  hashtags: [],
  commentPolicy: "open",
  photo: null,
  moderationState: "approved",
  featureRequest: null,
  revision: 0,
  mutationVersion: 0,
  editedAt: null,
  createdAt: "2026-08-05T12:00:00.000Z",
  updatedAt: "2026-08-05T12:00:00.000Z",
  author: { handle: "alice" },
  nameHidden: false,
  ownedByViewer: false,
} satisfies SocialPostDTO;

describe("Social Venue name projection", () => {
  it("resolves a real label only after exact Venue authority", async () => {
    await expect(projectSocialVenueName({ ...base, ownedByViewer: true })).resolves.toMatchObject({
      venueId: "venue-a", venueName: "The Venue", ownedByViewer: true,
    });
    await expect(projectSocialVenueName({
      ...base, venueId: null, venueProjected: false,
    })).resolves.toMatchObject({ venueId: null, venueName: null, venueProjected: false });
  });

  it("keeps a pint estimate with the canonical pub and only on posts that may name it", async () => {
    vi.mocked(readVenuePintDisplays).mockClear();
    const [current, former, withoutPrice, withheld] = await projectSocialVenueNames([
      base,
      { ...base, id: "post-b", venueId: "venue-old" },
      { ...base, id: "post-c", venueId: "venue-b" },
      { ...base, id: "post-d", venueProjected: false },
    ]);
    expect(readVenuePintDisplays).toHaveBeenCalledExactlyOnceWith([{ id: "venue-a" }, { id: "venue-b" }]);
    const estimate = { priceGbp: 5.6, estimated: true };
    expect(current).toHaveProperty("pintPrice", estimate);
    expect(former).toHaveProperty("pintPrice", estimate);
    expect(withoutPrice).not.toHaveProperty("pintPrice");
    expect(withheld).not.toHaveProperty("pintPrice");
  });
});

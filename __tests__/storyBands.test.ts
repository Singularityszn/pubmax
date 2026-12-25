import { describe, it, expect } from "vitest";

import {
  STORY_BANDS,
  validateAllStoryBands,
  bandById,
  type StoryBand,
} from "@/lib/storyBands";
import { bandMemberPubs, bandsForVenueIn } from "@/lib/storyBandVenueProximity";
import { landmarks } from "@/lib/landmarks";
import type { Venue } from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";

// bandMemberPubs only reads latitude/longitude/hasStory/id/name — a partial cast
// keeps the fixture honest without the full Venue shape (mirrors landmarks.test).
function makeVenue(id: string, lat: number, lng: number, hasStory: boolean): Venue {
  return { id, name: id, latitude: lat, longitude: lng, hasStory } as Venue;
}

describe("story band DTO validation", () => {

  it("detects a duplicate band id across the set", () => {
    const dup = validateAllStoryBands([defined(STORY_BANDS[0]), defined(STORY_BANDS[0])]);
    expect(defined(dup[defined(STORY_BANDS[0]).id]).join(" ")).toMatch(/duplicate band id/);
  });
});

describe("bandMemberPubs matching", () => {
  const royal = bandById("royal-civic") as StoryBand;
  const bigBen = landmarks.find((l) => l.id === "big-ben")!;

  it("includes only story pubs within the radius of an anchor", () => {
    const [lng, lat] = bigBen.coordinates;
    const venues = [
      makeVenue("on-anchor-story", lat, lng, true), // 0 km from an anchor
      makeVenue("on-anchor-no-story", lat, lng, false), // excluded: not a story pub
      makeVenue("far-story", 51.7, 0.2, true), // excluded: far from every anchor
    ];
    const ids = bandMemberPubs(royal, venues, landmarks).map((member) => member.venue.id);
    expect(ids).toContain("on-anchor-story");
    expect(ids).not.toContain("on-anchor-no-story");
    expect(ids).not.toContain("far-story");
  });
});

describe("bandsForVenueIn membership (place stories)", () => {

  it("returns [] for a venue far from every corridor", () => {
    const venue = { latitude: 51.7, longitude: 0.25 };
    expect(bandsForVenueIn(venue, STORY_BANDS, landmarks)).toEqual([]);
  });
});

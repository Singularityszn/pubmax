import { describe, expect, it } from "vitest";

import {
  canEditNightStory,
  cleanNightMomentDraft,
  hasPublicationConsent,
  NIGHT_MOMENT_ALT_TEXT_MAX,
  type MomentConsent,
  type StoryContributor,
} from "@/lib/nightMemory";

describe("Night Memory domain policy", () => {
  it("carries author alt text through the trust boundary and caps its length", () => {
    const serverKey = "night-moments/host/mem/photo.webp";
    const draft = cleanNightMomentDraft({
      kind: "photo",
      caption: "The crew",
      mediaObjectKey: "avatars/someone/photo.jpg",
      altText: "  Four friends toasting pints at a candlelit table.  ",
    }, serverKey);
    expect(draft?.altText).toBe("Four friends toasting pints at a candlelit table.");
    expect(draft?.mediaObjectKey).toBe(serverKey);

    const capped = cleanNightMomentDraft({
      kind: "photo",
      mediaObjectKey: "messages/conversation/photo.jpg",
      altText: "a".repeat(NIGHT_MOMENT_ALT_TEXT_MAX + 50),
    }, serverKey);
    expect(capped?.altText?.length).toBe(NIGHT_MOMENT_ALT_TEXT_MAX);
    expect(capped?.mediaObjectKey).toBe(serverKey);

    expect(cleanNightMomentDraft({
      kind: "photo",
      caption: "No server upload",
      mediaObjectKey: "venue-1/drop-1/receipt.jpg",
    })?.mediaObjectKey).toBeNull();

    // Alt text alone never rescues an otherwise-empty Moment.
    expect(cleanNightMomentDraft({ kind: "photo", altText: "orphan description" })).toBeNull();
  });

  it("allows only active hosts and editors to shape a Story", () => {
    const contributors: StoryContributor[] = [
      { storyId: "story", profileId: "host", role: "host", status: "accepted", joinedAt: "now" },
      { storyId: "story", profileId: "editor", role: "editor", status: "accepted", joinedAt: "now" },
      { storyId: "story", profileId: "guest", role: "contributor", status: "accepted", joinedAt: "now" },
    ];
    expect(canEditNightStory("host", contributors)).toBe(true);
    expect(canEditNightStory("editor", contributors)).toBe(true);
    expect(canEditNightStory("guest", contributors)).toBe(false);
  });

  it("requires the Moment owner's current approval for publication", () => {
    const consent: MomentConsent = {
      storyId: "story",
      momentId: "moment",
      ownerId: "person",
      status: "approved",
      decidedAt: "now",
    };
    expect(hasPublicationConsent("person", "moment", [consent])).toBe(true);
    expect(hasPublicationConsent("someone-else", "moment", [consent])).toBe(false);
    expect(hasPublicationConsent("person", "moment", [{ ...consent, status: "withdrawn" }])).toBe(false);
  });
});

import { describe, expect, it } from "vitest";

import {
  directVenueImageUrl,
  resolveVenueImage,
} from "@/lib/venueImages";

describe("directVenueImageUrl", () => {
  it("rejects redirect/share hosts that do not render as direct images", () => {
    expect(directVenueImageUrl("https://images.app.goo.gl/abc")).toBe("");
    expect(directVenueImageUrl("https://search.app.goo.gl/abc")).toBe("");
  });
});

// E3′ — one shared source-pick + provenance resolver behind VenueImage
// (components/media/VenueImage.tsx). These tests exercise the pure logic;
// the component itself is DOM-only and covered by the Playwright shots.
describe("resolveVenueImage", () => {
  it("refuses a photo with unknown provenance and continues to a known source", () => {
    const unknown = { url: "https://unknown.example/photo.jpg", provenance: "unknown" };
    const community = { url: "https://storage.example/photo.jpg", provenance: "community" as const };
    const sources = [unknown, community] as Parameters<typeof resolveVenueImage>[0];
    expect(resolveVenueImage(sources)).toEqual({ url: community.url, provenance: "community" });
    expect(resolveVenueImage([unknown] as Parameters<typeof resolveVenueImage>[0])).toBeNull();
  });
});

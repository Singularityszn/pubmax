import { describe, it, expect } from "vitest";

import {
  encodeCrawlStory,
  decodeCrawlStory,
  totalGbp,
  type CrawlStory,
} from "@/lib/crawlStory";

const sample: CrawlStory = {
  title: "Last train from Soho",
  caption: "A tidy little chaos loop before the tube dies.",
  vibeTags: ["chaotic", "last train", "cheap"],
  stops: [
    { venueId: "venue-a1", name: "The Coach & Horses", priceGbp: 6.2, note: "start here" },
    { venueId: "venue-b2", name: "The French House", priceGbp: 7.5 },
    { venueId: "venue-c3", name: "Bradley's Spanish Bar", priceGbp: null },
  ],
  createdAt: "2026-07-05",
};

describe("encodeCrawlStory / decodeCrawlStory", () => {
  it("round-trips a story to an equal value", () => {
    const encoded = encodeCrawlStory(sample);
    const decoded = decodeCrawlStory(encoded);
    expect(decoded).not.toBeNull();
    // A null price is omitted on the wire, so compare against the normalised shape.
    expect(decoded).toEqual({
      title: sample.title,
      caption: sample.caption,
      vibeTags: sample.vibeTags,
      stops: [
        { venueId: "venue-a1", name: "The Coach & Horses", priceGbp: 6.2, note: "start here" },
        { venueId: "venue-b2", name: "The French House", priceGbp: 7.5 },
        { venueId: "venue-c3", name: "Bradley's Spanish Bar" },
      ],
      createdAt: "2026-07-05",
    });
  });
});

describe("totalGbp", () => {
  it("sums stop prices, ignoring nullish ones", () => {
    expect(totalGbp(sample)).toBeCloseTo(13.7, 5);
  });
});

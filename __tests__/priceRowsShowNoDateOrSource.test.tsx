import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import TonightBoard from "@/components/discovery/TonightBoard";
import FeedCard from "@/components/feed/FeedCard";
import type { FeedItem } from "@/lib/feed";

const LOGGED_AT = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

function text(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

function expectPriceOnly(html: string, price: string, source: string) {
  const shown = text(html);
  expect(shown).toContain(price);
  expect(html).not.toContain("<time");
  expect(shown).not.toMatch(/\bago\b|\blogged\b|yesterday/i);
  expect(shown).not.toContain(source);
}

describe("a list row shows a price with no date and no source", () => {
  it("keeps the Tonight board row to the pub, the drinker and the price", () => {
    const html = renderToStaticMarkup(createElement(TonightBoard, {
      entries: [{ rank: 1, venueId: "venue-1", venueName: "The Harp", priceGbp: 4.2, handle: "mia", createdAt: LOGGED_AT }],
    }));
    expectPriceOnly(html, "£4.20", "Contributor");
  });

  it.each([[[]], [["https://example.com/pint.jpg"]]])("keeps a priced feed drop free of its source and time (photos %j)", (photoUrls) => {
    const item: FeedItem = {
      type: "pint_drop",
      id: "drop-1",
      createdAt: LOGGED_AT,
      handle: "mia",
      venueId: "venue-1",
      venueName: "The Harp",
      venueMapUrl: "/map?sel=venue-1" as FeedItem["venueMapUrl"],
      photoUrls,
      caption: "",
      priceGbp: 4.2,
      measure: "pint",
      vibeTags: [],
      provenance: "contributor",
      drink: "Lager",
      era: "",
    };
    const html = renderToStaticMarkup(createElement(FeedCard, {
      item,
      summary: { counts: {}, mine: [] },
      onToggleReaction: () => undefined,
    }));
    expectPriceOnly(html, "4.20", "Contributor");
  });
});

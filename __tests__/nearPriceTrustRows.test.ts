import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { NearMeCardList } from "@/components/nearme/NearMeNow";
import type { NearMeCard } from "@/lib/nearMeAnswer";
import type { NearPriceTrustResponse } from "@/lib/nearPriceTrust";

const CARDS: NearMeCard[] = [
  {
    id: "venue-a",
    name: "The First Pint",
    borough: "Westminster", lat: 51.5, lng: -0.1,
    cheapestPrice: 3.25,
    distanceKm: 0.2,
    walkMinutes: 3,
  },
  {
    id: "venue-b",
    name: "The Second Pint",
    borough: "Camden", lat: 51.5, lng: -0.1,
    cheapestPrice: 4.5,
    distanceKm: 0.4,
    walkMinutes: 5,
  },
];

function render(priceTrust: "loading" | NearPriceTrustResponse): string {
  const markup = renderToStaticMarkup(
    createElement(NearMeCardList, {
      cards: CARDS,
      onOpen: () => undefined,
      priceTrust,
    }),
  );
  expect(markup).toContain("£3.25");
  expect(markup).toContain("£4.50");
  return markup;
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe("/near price trust rows", () => {
  it("keeps useful prices visible while publisher evidence loads", () => {
    const markup = render("loading");

    expect(markup).toContain("£3.25");
    expect(markup).toContain("£4.50");
    expect(occurrences(markup, "On record · Checking publisher")).toBe(0);
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { NearMeCardList } from "@/components/nearme/NearMeNow";
import { isoDate, PINT_DATASET_OBSERVED_AT } from "@/lib/dataFreshness";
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

describe("/near price trust rows", () => {

  it("does not attach evidence to a card when its price has changed", () => {
    const markup = render({
      status: "ready",
      collectedAt: isoDate(PINT_DATASET_OBSERVED_AT),
      results: [
        { venueId: "venue-a", price: 9.99, publisher: "Wrong price publisher", observedAt: null },
        { venueId: "venue-b", price: 4.5, publisher: null, observedAt: null },
      ],
    });

    expect(markup).toContain("£3.25");
    expect(markup).not.toContain("Wrong price publisher");
    expect(markup).not.toContain("On record · Publisher could not be checked");
  });

  it("prints neither a dataset caption nor the response date", () => {
    const markup = render({
      status: "ready",
      collectedAt: "2026-07-04",
      results: [{ venueId: "venue-a", price: 3.25, publisher: "Pint Prices", observedAt: null }],
    });

    expect(markup).not.toContain("Pub list refreshed");
    expect(markup).not.toContain("4 Jul");
  });
});

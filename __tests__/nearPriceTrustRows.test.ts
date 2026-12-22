import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { NearMeCardList } from "@/components/nearme/NearMeNow";
import { isoDate, PINT_DATASET_OBSERVED_AT } from "@/lib/dataFreshness";
import type { NearMeCard } from "@/lib/nearMeAnswer";
import { NEAR_PRICE_TRUST_CAPTION, type NearPriceTrustResponse } from "@/lib/nearPriceTrust";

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

  it("keeps prices without named or missing-publisher attribution", () => {
    const markup = render({
      status: "ready",
      collectedAt: isoDate(PINT_DATASET_OBSERVED_AT),
      results: [
        { venueId: "venue-a", price: 3.25, publisher: "Pint Prices", observedAt: null },
        { venueId: "venue-b", price: 4.5, publisher: null, observedAt: null },
      ],
    });

    expect(markup).not.toContain("On record · Pint Prices");
    expect(markup).not.toContain("On record · Publisher not recorded");
    expect(occurrences(markup, NEAR_PRICE_TRUST_CAPTION)).toBe(0);
  });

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

  it("omits attribution after a failed evidence read", () => {
    const markup = render({
      status: "degraded",
      collectedAt: isoDate(PINT_DATASET_OBSERVED_AT),
      results: [],
    });

    expect(occurrences(markup, "On record · Publisher could not be checked")).toBe(0);
    expect(markup).not.toContain("Publisher not recorded");
  });

  it("omits attribution after a mixed degraded response", () => {
    const markup = render({
      status: "degraded",
      collectedAt: isoDate(PINT_DATASET_OBSERVED_AT),
      results: [
        { venueId: "venue-a", price: 3.25, publisher: "Pint Prices", observedAt: null },
      ],
    });

    expect(markup).not.toContain("On record · Pint Prices");
    expect(occurrences(markup, "On record · Publisher could not be checked")).toBe(0);
  });

  it("omits attribution for dated and undated rows", () => {
    const markup = render({
      status: "ready",
      collectedAt: isoDate(PINT_DATASET_OBSERVED_AT),
      results: [
        { venueId: "venue-a", price: 3.25, publisher: "Pint Prices", observedAt: "2026-07-03T23:10:47.000Z" },
        { venueId: "venue-b", price: 4.5, publisher: null, observedAt: null },
      ],
    });

    expect(markup).not.toContain("On record · Pint Prices · read 4 Jul");
    expect(markup).not.toContain("On record · Publisher not recorded<");
    expect(markup).not.toContain("read 2 Oct");
    expect(markup).not.toContain("Prices last collected");
  });

  it("captions the list with the dataset stamp instead of an arbitrary response date", () => {
    const markup = render({
      status: "ready",
      collectedAt: "2026-07-04",
      results: [{ venueId: "venue-a", price: 3.25, publisher: "Pint Prices", observedAt: null }],
    });

    expect(markup).not.toContain(NEAR_PRICE_TRUST_CAPTION);
    expect(markup).not.toContain("4 Jul");
  });
});

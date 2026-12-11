import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  answerEvidenceFor,
  LANDING_FALLBACK_RECEIPT_HREF,
  LANDING_RECEIPT_LABEL,
  pintDropDoorHref,
} from "@/lib/landingHero";
import { mapLogIntentPrice } from "@/lib/mapLogIntent";
import { defined } from "@/__tests__/helpers/defined";

const NOW = Date.parse("2026-09-04T12:00:00.000Z");

describe("landing hero policy", () => {
  it("says what the receipt door does, rather than asking a riddle about a price", () => {
    // UX audit 16 Oct 2026: "Still £6.50?" did not say it opened a composer.
    expect(LANDING_RECEIPT_LABEL).toBe("Log what you paid");
  });

  it("opens the Pint Drop door of that pub: the map, that pub selected, the composer open", () => {
    expect(pintDropDoorHref("venue-eltcmh")).toBe("/map?sel=venue-eltcmh&log=1");
  });

  it("carries the figure the tap printed, so the composer opens holding it", () => {
    // #1462 — a door from a card that printed £6.50 landing on an empty field
    // asks the reader to type back the number it just showed them.
    expect(pintDropDoorHref("venue-eltcmh", 6.5)).toBe(
      "/map?sel=venue-eltcmh&log=1&price=6.50",
    );
    expect(pintDropDoorHref("venue-eltcmh", 4.2)).toBe(
      "/map?sel=venue-eltcmh&log=1&price=4.20",
    );
    expect(mapLogIntentPrice(defined(pintDropDoorHref("venue-eltcmh", 6.5).split("?")[1]))).toBe("6.50");
  });

  it("seeds the composer with the figure the card printed", () => {
    for (const priceGbp of [2.99, 4.2, 6.5, 12]) {
      const seeded = mapLogIntentPrice(defined(pintDropDoorHref("venue-x", priceGbp).split("?")[1]));
      expect(seeded).toBe(priceGbp.toFixed(2));
    }
  });

  it("leaves the door plain when there is no figure to carry", () => {
    expect(pintDropDoorHref("venue-eltcmh", Number.NaN)).toBe("/map?sel=venue-eltcmh&log=1");
    expect(pintDropDoorHref("venue-eltcmh", 0)).toBe("/map?sel=venue-eltcmh&log=1");
    expect(pintDropDoorHref("venue-eltcmh", -6.5)).toBe("/map?sel=venue-eltcmh&log=1");
  });

  it("keeps the plain receipt door for a document with no card behind it", () => {
    // Quiet, and it asks for no location: only the primary carries locate=1.
    expect(LANDING_FALLBACK_RECEIPT_HREF).toBe("/map?log=1");
    expect(LANDING_FALLBACK_RECEIPT_HREF).not.toContain("locate=1");
  });

  it("reads publisher and standing off the price rows through the one decider", () => {
    const named = answerEvidenceFor(
      {
        priceGbp: 6.5,
        prices: [
          { app_price_id: "p1", pint_name: "X", price_gbp: 6.5 },
          {
            app_price_id: "p2",
            pint_name: "PRAVHA",
            price_gbp: 6.5,
            pub_url: "https://www.pint-prices.com/pub/x",
            scraped_at_values: "2026-07-03T23:10:47+00:00",
          },
        ],
      },
    );
    // Read at 23:10 UTC on 3 July, which London calls 4 July: the day a caption prints.
    expect(named).toEqual({
      publisher: { label: "Pint Prices", url: "https://www.pint-prices.com/pub/x" },
      standing: "listed",
      observedOn: "2026-07-04",
    });
    const unnamed = answerEvidenceFor(
      { priceGbp: 6.5, prices: [{ app_price_id: "p1", pint_name: "X", price_gbp: 6.5 }] },
    );
    expect(unnamed).toEqual({ publisher: null, standing: "none", observedOn: null });
    // An old listing stays listed.
    const old = answerEvidenceFor(
      {
        priceGbp: 6.5,
        prices: [
          {
            app_price_id: "p1",
            pint_name: "X",
            price_gbp: 6.5,
            pub_url: "https://www.pint-prices.com/pub/x",
            scraped_at_values: "2024-07-03T12:00:00Z",
          },
        ],
      },
    );
    expect(old.standing).toBe("listed");
  });

  it("keeps an official menu's publisher link and source-read day without calling it community-confirmed", () => {
    const evidence = answerEvidenceFor({
      priceGbp: 6.5,
      prices: [{
        app_price_id: "official-menu",
        pint_name: "PRAVHA",
        price_gbp: 6.5,
        pub_url: "https://pub.example/drinks",
        scraped_at_values: "2026-07-04T12:00:00+01:00",
      }],
    });
    expect(evidence).toEqual({
      publisher: { label: "pub.example", url: "https://pub.example/drinks" },
      standing: "listed",
      observedOn: "2026-07-04",
    });
  });

  it("dates a listing by the day its own row was read, never by a later re-collection", () => {
    // Two pubs in one bundle: one the latest re-read restated, one it did not.
    // Each keeps the day its own row was read at the source.
    const restated = answerEvidenceFor(
      {
        priceGbp: 6,
        prices: [
          {
            app_price_id: "p1",
            pint_name: "MAHOU",
            price_gbp: 6,
            pub_url: "https://www.pint-prices.com/pub/bradleys",
            scraped_at_values: "2026-07-03T23:10:47+00:00|2026-10-02T11:48:33+00:00",
          },
        ],
      },
    );
    const unread = answerEvidenceFor(
      {
        priceGbp: 6,
        prices: [
          {
            app_price_id: "p2",
            pint_name: "ASPALL DRAUGHT CYDER",
            price_gbp: 6,
            pub_url: "https://tattoo-bar.co.uk/menu",
            scraped_at_values: "2026-08-21T15:44:29.901Z",
          },
        ],
      },
    );
    expect(restated.observedOn).toBe("2026-10-02");
    expect(unread.observedOn).toBe("2026-08-21");
    // A published row that records no read cannot claim a listing.
    const undated = answerEvidenceFor(
      {
        priceGbp: 6,
        prices: [
          { app_price_id: "p3", pint_name: "X", price_gbp: 6, pub_url: "https://www.pint-prices.com/pub/x" },
        ],
      },
    );
    expect(undated).toEqual({
      publisher: { label: "Pint Prices", url: "https://www.pint-prices.com/pub/x" },
      standing: "none",
      observedOn: null,
    });
  });

  it("takes a row re-read this morning as evidence this morning", () => {
    const evidence = answerEvidenceFor(
      {
        priceGbp: 6,
        prices: [
          {
            app_price_id: "p1",
            pint_name: "MAHOU",
            price_gbp: 6,
            pub_url: "https://www.pint-prices.com/pub/bradleys",
            scraped_at_values: "2026-10-02T07:09:42Z",
          },
        ],
      },
    );
    expect(evidence).toMatchObject({ standing: "listed", observedOn: "2026-10-02" });
  });

  it("does not borrow the publisher or date from a different price", () => {
    const evidence = answerEvidenceFor({
      priceGbp: 5.9,
      prices: [
        { app_price_id: "cheap", pint_name: "LONDON PRIDE", price_gbp: 5.9 },
        {
          app_price_id: "dear", pint_name: "AMSTEL", price_gbp: 6.35,
          pub_url: "https://example.com/menu", scraped_at_values: "2026-10-02T11:48:33Z",
        },
      ],
    });
    expect(evidence).toEqual({ publisher: null, standing: "none", observedOn: null });
  });

  it("dates the row that carries the printed figure", () => {
    const evidence = answerEvidenceFor(
      {
        priceGbp: 5.9,
        prices: [
          {
            app_price_id: "p1",
            pint_name: "AMSTEL",
            price_gbp: 6.35,
            pub_url: "https://www.pint-prices.com/pub/cheese",
            scraped_at_values: "2026-07-03T23:10:47+00:00",
          },
          {
            app_price_id: "p2",
            pint_name: "LONDON PRIDE",
            price_gbp: 5.9,
            pub_url: "https://www.pint-prices.com/pub/cheese",
            scraped_at_values: "2026-10-02T11:48:33+00:00",
          },
        ],
      },
    );
    expect(evidence.observedOn).toBe("2026-10-02");
  });
});

describe("landing price evidence", () => {
  beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([
    { timestamp: "2026-07-03T23:10:47+00:00", day: "2026-07-04" },
    { timestamp: "2026-07-03T23:10:47Z", day: "2026-07-04" },
    { timestamp: "2026-07-04T00:10:47+02:00", day: "2026-07-03" },
    { timestamp: "2026-01-03T23:10:47+00:00", day: "2026-01-03" },
    { timestamp: "2026-07-03", day: "2026-07-03" },
    { timestamp: "not-a-date", day: null },
    { timestamp: undefined, day: null },
  ])("uses the London read day for $timestamp in rows and nearby fallbacks", async ({ timestamp, day }) => {
    const { landingPriceEvidence } = await import("@/lib/landingPriceEvidence");
    const rowEvidence = landingPriceEvidence(4, [{
      price_gbp: 4,
      pub_url: "https://www.pint-prices.com/pub/one",
      scraped_at_values: timestamp,
    }]);
    const fallbackEvidence = landingPriceEvidence(4, undefined, {
      priceSource: "Pint Prices",
      priceObservedAt: timestamp,
    });
    for (const evidence of [rowEvidence, fallbackEvidence]) {
      expect(evidence).toEqual({ source: "Pint Prices", observedOn: day });
    }
  });

  it("only names the publisher and date of the row carrying the displayed price", async () => {
    const { landingPriceEvidence } = await import("@/lib/landingPriceEvidence");
    const rows = [
      { price_gbp: 5, pub_url: "https://www.pint-prices.com/pub/one", scraped_at_values: "2026-01-05" },
      { price_gbp: 4, pub_url: "https://www.pint-prices.com/pub/two", scraped_at_values: "2026-02-06" },
    ];
    expect(landingPriceEvidence(4, rows)).toEqual({ source: "Pint Prices", observedOn: "2026-02-06" });
    expect(landingPriceEvidence(3, rows)).toEqual({ source: null, observedOn: null });
  });
});

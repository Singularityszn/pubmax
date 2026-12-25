import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  answerEvidenceFor,
} from "@/lib/landingHero";

const NOW = Date.parse("2026-09-04T12:00:00.000Z");

describe("landing hero policy", () => {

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
});

describe("landing price evidence", () => {
  beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
  afterEach(() => { vi.useRealTimers(); });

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

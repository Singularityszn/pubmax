import { describe, expect, it } from "vitest";

import {
  PRICE_STANDINGS,
  priceStandingFigure,
  priceStandingFor,
  priceStandingLabel,
  standingCarriesAuthority,
} from "@/lib/priceTier";
import * as priceTierModule from "@/lib/priceTier";

const NOW = Date.parse("2026-09-03T12:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString();

describe("price standings", () => {
  it("names four standings and gives every one a label, and no tone", () => {
    expect(PRICE_STANDINGS).toEqual(["confirmed", "listed", "estimate", "none"]);
    // Colour on a price is its BAND (lib/priceBand.ts), never its standing.
    expect("PRICE_STANDING_TONE" in priceTierModule).toBe(false);
    for (const standing of PRICE_STANDINGS) {
      expect(priceStandingLabel(standing).length).toBeGreaterThan(0);
    }
  });

  it("takes the strongest claim the evidence supports", () => {
    const decision = priceStandingFor(
      {
        confirmed: { priceGbp: 5.4, observedAt: daysAgo(2) },
        listed: { priceGbp: 5.9, sourceUrl: "https://pub.example/menu", observedAt: daysAgo(2) },
        estimate: { priceGbp: 6.2, basis: "chain_menu", sampleSize: 12, computedAt: daysAgo(1) },
      },
    );
    expect(decision.standing).toBe("confirmed");
    expect(decision.priceGbp).toBe(5.4);
  });

  it("keeps a confirmation standing however old it is", () => {
    const decision = priceStandingFor({ confirmed: { priceGbp: 5.4, observedAt: daysAgo(400) } });
    expect(decision.standing).toBe("confirmed");
    expect(decision.priceGbp).toBe(5.4);
  });

  it("keeps an April listing as the listed price in November, ahead of an estimate", () => {
    const april = { priceGbp: 5.85, sourceUrl: "https://guinndex.example/pub", observedAt: "2026-04-11", publisher: "Guinndex" };
    const estimate = { priceGbp: 5.5, basis: "postcode_area:LL", sampleSize: 26, computedAt: "2026-11-23T07:45:21.844Z" };

    const decision = priceStandingFor({ listed: april, estimate });
    expect(decision.standing).toBe("listed");
    expect(priceStandingFigure(decision)).toBe("£5.85");
    expect(decision.sourceUrl).toBe(april.sourceUrl);
  });

  it("refuses a listed price whose source is not a public http(s) URL", () => {
    for (const sourceUrl of ["", "javascript:alert(1)", "file:///menu", "https://user:pw@pub.example/menu"]) {
      const decision = priceStandingFor(
        { listed: { priceGbp: 5.9, sourceUrl, observedAt: daysAgo(1) } },
      );
      expect(decision.standing).not.toBe("listed");
    }
  });

  it("refuses an estimate that will not name its basis, its sample or its day", () => {
    const complete = { priceGbp: 6, basis: "chain_menu", sampleSize: 9, computedAt: daysAgo(1) };
    expect(priceStandingFor({ estimate: complete }).standing).toBe("estimate");
    expect(priceStandingFor({ estimate: { ...complete, basis: "  " } }).standing).toBe("none");
    expect(priceStandingFor({ estimate: { ...complete, sampleSize: 0 } }).standing).toBe("none");
    expect(priceStandingFor({ estimate: { ...complete, computedAt: "not a date" } }).standing).toBe("none");
  });

  it("prints an estimate as a price while retaining its internal standing", () => {
    const estimate = priceStandingFor(
      { estimate: { priceGbp: 5.8, basis: "regional_baseline", sampleSize: 40, computedAt: daysAgo(1) } },
    );
    expect(priceStandingFigure(estimate)).toBe("£5.80");

    const listed = priceStandingFor(
      { listed: { priceGbp: 5.8, sourceUrl: "https://pub.example/menu", observedAt: daysAgo(1) } },
    );
    expect(priceStandingFigure(listed)).toBe("£5.80");
  });

  it("answers null rather than an empty string when there is no figure", () => {
    expect(priceStandingFigure(priceStandingFor({}))).toBeNull();
  });

  it("keeps a modelled price out of every lane that speaks with authority", () => {
    expect(standingCarriesAuthority("confirmed")).toBe(true);
    expect(standingCarriesAuthority("listed")).toBe(true);
    expect(standingCarriesAuthority("estimate")).toBe(false);
    expect(standingCarriesAuthority("none")).toBe(false);
  });
});


it("accepts old observations and rejects invalid or future dates", () => {
  for (const observedAt of ["invalid", "2999-01-01"]) {
    expect(priceStandingFor({ listed: { priceGbp: 4, sourceUrl: "https://pub.example/menu", observedAt } }).standing).toBe("none");
    expect(priceStandingFor({ confirmed: { priceGbp: 4, observedAt } }).standing).toBe("none");
  }
  expect(priceStandingFor({ listed: { priceGbp: 4, sourceUrl: "https://pub.example/menu", observedAt: "2000-01-01" } }).standing).toBe("listed");
});

// Money formatting and parsing. Each property carries its label:
// PROVED (exhaustive over the stated domain) or HELD (no counterexample found).

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { correctionPrice, priceCorrection, readTypedPrice } from "@/lib/businessPrices";
import {
  COMMUNITY_PRICE_MAX_GBP,
  COMMUNITY_PRICE_MIN_GBP,
  agreesWithinTolerance,
  roundToPennies,
  validateCommunityPrice,
} from "@/lib/communityPrice";
import {
  currencyForVenueId,
  currencySymbol,
  formatGbp,
  formatMoney,
  formatMoneyPence,
  formatPence,
  formatPinPriceLabel,
  formatPintMoney,
  poundFigureFor,
  type PriceCurrency,
} from "@/lib/formatGbp";
import { buildLeagueTable, latestPintIndexObservations } from "@/lib/pintIndex";
import { priceStandingFigure, priceStandingFor, standingCarriesAuthority } from "@/lib/priceTier";
import { formatPrice } from "@/lib/venues";

import {
  anyVenueId, hostileNumber, ieVenueId, poundVenueId, printSeed, realDrinkPriceUpdateFiles, realIeRows, realLondonPriceRows,
  realPintIndexSnapshot, realSlimRows, run,
} from "./pricesInvariantKit";

printSeed("prices.money");

const CURRENCIES: readonly PriceCurrency[] = ["GBP", "EUR"];
const MONEY = /^[£€]\d+\.\d{2}$/;
const twoDecimals = (minor: number) => `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, "0")}`;

describe("money: two decimals and no change of pence", () => {
  it("PROVED: every whole amount from 0 to 2,000,000 minor units prints its own pence, in both currencies", async () => {
    for (let minor = 0; minor <= 2_000_000; minor += 1) {
      const expected = twoDecimals(minor);
      if (formatMoneyPence(minor, "GBP") !== `£${expected}` || formatMoneyPence(minor, "EUR") !== `€${expected}`
        || formatPence(minor) !== `£${expected}` || formatGbp(minor / 100) !== `£${expected}`
        || formatMoney(minor / 100, "EUR") !== `€${expected}`) {
        throw new Error(`${minor} minor units printed ${formatMoneyPence(minor, "GBP")} and ${formatMoneyPence(minor, "EUR")}`);
      }
    }
  });

  it("PROVED: the pin label agrees with the money formatter for every whole amount from 1 to 2,000,000", async () => {
    for (let minor = 1; minor <= 2_000_000; minor += 1) {
      for (const currency of CURRENCIES) {
        if (formatPinPriceLabel(minor / 100, currency) !== formatMoney(minor / 100, currency)) {
          throw new Error(`${minor}: pin ${formatPinPriceLabel(minor / 100, currency)} against ${formatMoney(minor / 100, currency)}`);
        }
      }
    }
  });

  it("HELD: a finite amount from 0 to below 1e21 always prints a symbol, digits and two decimals", async () => {
    await fc.assert(fc.property(fc.double({ min: 0, max: 1e20, noNaN: true }), fc.constantFrom(...CURRENCIES), (value, currency) => {
      expect(formatMoney(value, currency)).toMatch(MONEY);
      expect(formatMoney(value, currency).startsWith(currencySymbol(currency))).toBe(true);
    }), run);
  });

  it("HELD: the pin label is null or a positive money figure below 1e19, never a placeholder", async () => {
    await fc.assert(fc.property(fc.oneof(hostileNumber.filter((value) => !(value >= 1e19)), fc.constant(null), fc.constant(undefined)),
      fc.constantFrom(...CURRENCIES), (value, currency) => {
        const label = formatPinPriceLabel(value, currency);
        if (label === null) {
          expect(typeof value === "number" && Number.isFinite(value) && Math.round(value * 100) > 0).toBe(false);
          return;
        }
        expect(label).toMatch(MONEY);
        expect(label).not.toMatch(/^[£€]0\.00$/);
        expect(label).toBe(formatMoneyPence(Math.round((value as number) * 100), currency));
      }), run);
  });

  it("HELD: part of a pint price prints pence below one pound and pounds from one pound", async () => {
    await fc.assert(fc.property(fc.integer({ min: 0, max: 5000 }), (minor) => {
      expect(formatPintMoney(minor / 100)).toBe(minor < 100 ? `${minor}p` : `£${twoDecimals(minor)}`);
    }), run);
  });

  it("HELD: rounding to pennies is idempotent and keeps a whole amount", async () => {
    await fc.assert(fc.property(hostileNumber.filter((value) => Number.isFinite(value) && Math.abs(value) < 1e12), (value) => {
      const once = roundToPennies(value);
      expect(roundToPennies(once)).toBe(once);
      expect(Math.abs(once - value)).toBeLessThanOrEqual(0.005 + Math.abs(value) * 1e-12);
    }), run);
    for (let minor = 0; minor <= 500_000; minor += 1) {
      if (roundToPennies(minor / 100) !== minor / 100) throw new Error(`${minor} moved to ${roundToPennies(minor / 100)}`);
    }
  });

  it("HELD: every real price in the London list, the slim index and the Irish rows is whole pence and prints unchanged", async () => {
    const figures: [number, PriceCurrency][] = [
      ...realLondonPriceRows().flatMap((row) => (typeof row.price_gbp === "number" ? [[row.price_gbp, "GBP"] as [number, PriceCurrency]] : [])),
      ...realSlimRows().flatMap((row) => (typeof row.cheapestPrice === "number" ? [[row.cheapestPrice, "GBP"] as [number, PriceCurrency]] : [])),
      ...realIeRows().flatMap((row) => (typeof row.priceEur === "number" ? [[row.priceEur, "EUR"] as [number, PriceCurrency]] : [])),
    ];
    expect(figures.length).toBeGreaterThan(8000);
    for (const [value, currency] of figures) {
      const minor = Math.round(value * 100);
      expect(Math.abs(value * 100 - minor)).toBeLessThan(1e-6);
      expect(formatMoney(value, currency)).toBe(`${currencySymbol(currency)}${twoDecimals(minor)}`);
      expect(formatPinPriceLabel(value, currency)).toBe(formatMoney(value, currency));
    }
  });
});

describe("money: the drink price updates and the Pint Index snapshot", () => {
  it("HELD: every real drink price update is a positive whole number of pence and prints unchanged (8 files)", () => {
    const files = realDrinkPriceUpdateFiles();
    expect(files.length).toBeGreaterThanOrEqual(8);
    let prices = 0;
    for (const { file, updates } of files) {
      for (const update of updates) {
        const value = update.priceGbp;
        if (typeof value !== "number") continue;
        prices += 1;
        const minor = Math.round(value * 100);
        expect(Number.isFinite(value) && value > 0, `${file} ${String(update.drinkName)}`).toBe(true);
        expect(Math.abs(value * 100 - minor), `${file} ${String(update.drinkName)}`).toBeLessThan(1e-6);
        expect(formatGbp(value)).toBe(`£${twoDecimals(minor)}`);
      }
    }
    expect(prices).toBeGreaterThan(1000);
  });

  it("HELD: every real Pint Index observation is whole pence, the league counts each pub once at its latest price, and each average is whole pence between its lowest and highest (2,069 observations)", () => {
    const snapshot = realPintIndexSnapshot() as unknown as Parameters<typeof buildLeagueTable>[0];
    const observations = snapshot.observations;
    expect(observations.length).toBeGreaterThan(2000);
    expect(new Set(observations.map((observation) => observation.sourceId)).size).toBe(observations.length);
    for (const observation of observations) {
      const minor = observation.pricePence;
      expect(typeof minor === "number" && Number.isSafeInteger(minor) && minor > 0, observation.venueId).toBe(true);
      expect(formatPence(minor)).toBe(`£${twoDecimals(minor)}`);
    }
    const latest = latestPintIndexObservations(observations);
    const venues = new Set(observations.map((observation) => observation.venueId));
    expect(latest.length).toBe(venues.size);
    for (const kept of latest) {
      const newest = Math.max(...observations.filter((other) => other.venueId === kept.venueId).map((other) => Date.parse(other.observedAt)));
      expect(Date.parse(kept.observedAt), kept.venueId).toBe(newest);
    }
    const league = buildLeagueTable(snapshot);
    expect(league.reduce((sum, row) => sum + row.pubCount, 0)).toBe(venues.size);
    for (const row of league) {
      expect(Math.abs(row.averageGbp * 100 - Math.round(row.averageGbp * 100)), row.slug).toBeLessThan(1e-6);
      expect(row.minGbp <= row.averageGbp && row.averageGbp <= row.maxGbp, row.slug).toBe(true);
    }
  });
});

describe("money: the currency of a pub", () => {
  it("PROVED from the code: a pub is EUR exactly when its id starts venue-ie-, and only a pound figure survives poundFigureFor", async () => {
    await fc.assert(fc.property(fc.oneof(anyVenueId, fc.string(), fc.constantFrom("", "venue-ie", "VENUE-IE-n1", " venue-ie-n1", "venue-ie-")),
      fc.oneof(hostileNumber, fc.constant(null)), (venueId, price) => {
        const euro = venueId.startsWith("venue-ie-");
        expect(currencyForVenueId(venueId)).toBe(euro ? "EUR" : "GBP");
        expect(poundFigureFor(venueId, price)).toBe(euro ? null : price);
      }), run);
    await fc.assert(fc.property(fc.constantFrom(null, undefined), hostileNumber, (venueId, price) => {
      expect(poundFigureFor(venueId, price)).toBe(price);
    }), { ...run, numRuns: 50 });
  });

  it("HELD: every Irish row has a venue-ie- id and no pound row has one", async () => {
    for (const row of realIeRows()) expect(currencyForVenueId(row.venueId)).toBe("EUR");
    for (const row of realSlimRows()) expect(currencyForVenueId(row.id)).toBe("GBP");
  });
});

describe("money: a typed price reads back as the price that was formatted", () => {
  it("PROVED: every whole amount from 0.01 to 500.00 round-trips through the pub price field, in both currencies", async () => {
    for (let minor = 1; minor <= 50_000; minor += 1) {
      for (const currency of CURRENCIES) {
        const other = currency === "GBP" ? "EUR" : "GBP";
        const text = formatMoney(minor / 100, currency);
        if (readTypedPrice(text, currency) !== minor / 100) throw new Error(`${text} read as ${readTypedPrice(text, currency)}`);
        if (readTypedPrice(text.slice(1), currency) !== minor / 100) throw new Error(`${text.slice(1)} did not read`);
        if (readTypedPrice(text, other) !== null) throw new Error(`${text} read as ${other}`);
      }
    }
  });

  it("PROVED: a correction carries its price back for every whole amount from 0.01 to 500.00", async () => {
    for (let minor = 1; minor <= 50_000; minor += 1) {
      for (const [currency, venueId] of [["GBP", "venue-uk-n1"], ["EUR", "venue-ie-n1"]] as const) {
        const { payload } = priceCorrection("Guinness, pint", minor / 100, currency);
        if (correctionPrice(payload, venueId) !== minor / 100) throw new Error(`${payload.body} lost its price`);
        const otherVenue = currency === "GBP" ? "venue-ie-n1" : "venue-uk-n1";
        if (correctionPrice(payload, otherVenue) !== null) throw new Error(`${payload.body} read in the other currency`);
      }
    }
  });

  it("HELD: the pub price field returns null or a whole amount above 0 and up to 500 for any text", async () => {
    const text = fc.oneof(
      fc.string({ unit: "grapheme", maxLength: 12 }),
      fc.tuple(fc.constantFrom("", "£", "€", "££", " £ ", "-", "+"), hostileNumber, fc.constantFrom("", " ", "p", "0", ",5")).map(([lead, value, tail]) => `${lead}${value}${tail}`),
      fc.tuple(fc.integer({ min: 0, max: 9999 }), fc.constantFrom(".", ","), fc.integer({ min: 0, max: 999 })).map(([a, mark, b]) => `${a}${mark}${b}`),
    );
    await fc.assert(fc.property(text, fc.constantFrom(...CURRENCIES), (typed, currency) => {
      const price = readTypedPrice(typed, currency);
      if (price === null) return;
      expect(price).toBeGreaterThan(0);
      expect(price).toBeLessThanOrEqual(500);
      expect(Math.abs(price * 100 - Math.round(price * 100))).toBeLessThan(1e-6);
      expect(readTypedPrice(formatMoney(price, currency), currency)).toBe(price);
    }), run);
  });

  it("PROVED: a logged price from 1.00 to 30.00 validates to itself, as a number and as text in the pub's currency", async () => {
    for (const venueId of ["venue-uk-n1", "venue-ie-n1", "venue-abc123"]) {
      const currency = currencyForVenueId(venueId);
      const otherSymbol = currency === "GBP" ? "€" : "£";
      for (let minor = COMMUNITY_PRICE_MIN_GBP * 100; minor <= COMMUNITY_PRICE_MAX_GBP * 100; minor += 1) {
        for (const typed of [minor / 100, twoDecimals(minor), formatMoney(minor / 100, currency), twoDecimals(minor).replace(".", ",")]) {
          const result = validateCommunityPrice({ venueId, drinkCategory: "beer", priceGbp: typed });
          if (!result.ok || result.value.priceGbp !== minor / 100) throw new Error(`${String(typed)} at ${venueId} gave ${JSON.stringify(result)}`);
        }
        const wrong = validateCommunityPrice({ venueId, drinkCategory: "beer", priceGbp: `${otherSymbol}${twoDecimals(minor)}` });
        if (wrong.ok) throw new Error(`${otherSymbol}${twoDecimals(minor)} was accepted at ${venueId}`);
      }
    }
  });

  it("HELD: a validated logged price is a whole amount from 1 to 30 and validates again to itself", async () => {
    const typed = fc.oneof(hostileNumber, hostileNumber.map(String), fc.string({ unit: "grapheme", maxLength: 10 }),
      fc.tuple(fc.constantFrom("£", "€", ""), fc.integer({ min: 0, max: 4000 })).map(([symbol, minor]) => `${symbol}${twoDecimals(minor)}`));
    await fc.assert(fc.property(anyVenueId, typed, (venueId, priceGbp) => {
      const result = validateCommunityPrice({ venueId, drinkCategory: "beer", priceGbp });
      if (!result.ok) return;
      const price = result.value.priceGbp;
      expect(price).toBeGreaterThanOrEqual(COMMUNITY_PRICE_MIN_GBP);
      expect(price).toBeLessThanOrEqual(COMMUNITY_PRICE_MAX_GBP);
      expect(roundToPennies(price)).toBe(price);
      expect(validateCommunityPrice(result.value)).toEqual(result);
    }), run);
  });

  it("HELD: a price below 1e300 agrees with itself, and agreement never accepts a figure that is not finite", async () => {
    await fc.assert(fc.property(hostileNumber, hostileNumber, (a, b) => {
      if (Math.abs(a) < 1e300 || !Number.isFinite(a)) expect(agreesWithinTolerance(a, a)).toBe(Number.isFinite(a));
      if (!Number.isFinite(a) || !Number.isFinite(b)) expect(agreesWithinTolerance(a, b)).toBe(false);
    }), run);
  });
});

describe("money: a standing prints its own figure and an estimate is never published", () => {
  const priceInput = fc.record({
    confirmed: fc.option(fc.record({ priceGbp: hostileNumber, observedAt: fc.constant("2026-12-01") }), { nil: null }),
    listed: fc.option(fc.record({ priceGbp: hostileNumber, sourceUrl: fc.constantFrom("https://pub.example/menu", "", "javascript:alert(1)", "ftp://x", "https://user:pw@pub.example/"), observedAt: fc.constant("2026-12-01") }), { nil: null }),
    estimate: fc.option(fc.record({ priceGbp: hostileNumber, basis: fc.constantFrom("locality:Camden", "", " "), sampleSize: fc.constantFrom(0, 1, 3, 2.5, -1, Number.NaN), computedAt: fc.constantFrom("2026-12-01", "never") }), { nil: null }),
  });

  it("HELD: the decision is the strongest evidence, holds a positive finite figure or none, and only a listed price has a source", async () => {
    await fc.assert(fc.property(priceInput, fc.constantFrom(...CURRENCIES), (input, currency) => {
      const decision = priceStandingFor(input);
      const positive = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0;
      expect(decision.standing === "none").toBe(decision.priceGbp === null);
      if (decision.priceGbp !== null) expect(positive(decision.priceGbp)).toBe(true);
      expect(decision.sourceUrl !== null).toBe(decision.standing === "listed");
      if (positive(input.confirmed?.priceGbp)) expect(decision.standing).toBe("confirmed");
      if (decision.standing === "estimate") {
        expect(positive(input.confirmed?.priceGbp)).toBe(false);
        expect(decision.priceGbp).toBe(input.estimate?.priceGbp);
        expect(standingCarriesAuthority(decision.standing)).toBe(false);
      }
      if (decision.standing === "listed") expect(decision.sourceUrl).toMatch(/^https?:\/\/pub\.example/);
      const figure = priceStandingFigure(decision, currency);
      expect(figure === null).toBe(decision.priceGbp === null);
      if (figure !== null && (decision.priceGbp as number) < 1e19) {
        expect(figure).toBe(formatMoney(decision.priceGbp as number, currency));
        expect(figure.startsWith(currencySymbol(currency))).toBe(true);
      }
    }), run);
  });

  it("HELD: no price prints the words No price, and a price prints as money in the pub's currency", async () => {
    await fc.assert(fc.property(fc.oneof(ieVenueId, poundVenueId), fc.option(fc.integer({ min: 1, max: 5000 }), { nil: null }), (venueId, minor) => {
      const currency = currencyForVenueId(venueId);
      const printed = formatPrice(minor === null ? null : minor / 100, currency);
      expect(printed).toBe(minor === null ? "No price" : `${currencySymbol(currency)}${twoDecimals(minor)}`);
    }), run);
  });
});

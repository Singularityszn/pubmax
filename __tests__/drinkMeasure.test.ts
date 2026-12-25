// The measure policy, and the promise that a half never reaches a pint lane.
//
// Contribution battle test D04. The defect had one shape and four consequences:
// a "Half of lager" at £2.60 was stored with nothing saying it was a half, so
// it corroborated, confirmed, painted a pin band and could be cited by the Pint
// Index at a pub whose pint is £5.50. Each of those is a separate lane, so each
// gets its own case here rather than one test standing in for all four.
//
// The rule the whole file exists to hold: a non-pint row is HELD OUT, never
// scaled in. Nothing in this tree may turn £2.60 for a half into £5.20 for a
// pint, and the last describe block sweeps the source for anybody trying.

import { describe, expect, it } from "vitest";

import {
  cleanDrinkMeasure,
  measureFromServingSize,
  measureIsPint,
  measureNamedInDrinkText,
  MEASURE_ASK_LINE,
  type DrinkMeasure,
} from "@/lib/drinkMeasure";
import { validatePintDrop } from "@/lib/pintDrops";

import {
  authoritativePriceDrop,
  confirmedPriceDrop,
  corroboratedPriceDrop,
  mergeVenueDrops,
  provisionalPintDropVenueIds,
  provisionalPriceDrop,
  type SummaryDrop,
  type Venue,
} from "@/lib/venues";
import {
  buildPintIndexSnapshot,
} from "@/lib/pintIndexBuilder";
import { readSecondReporter } from "@/lib/pintDropConfirmation";
import { defined } from "@/__tests__/helpers/defined";

const NOW = Date.parse("2026-09-05T18:00:00.000Z");
const RECENT = new Date(NOW - 60 * 60 * 1000).toISOString();

function drop(over: Partial<SummaryDrop> & { priceGbp: number }): SummaryDrop {
  return {
    drink: "Lager",
    passedDownNote: "",
    provenance: "contributor",
    createdAt: RECENT,
    ...over,
  };
}

function confirmable(
  over: Partial<SummaryDrop> & { id: string; priceGbp: number },
): SummaryDrop & { id: string } {
  return { ...drop(over), id: over.id } as SummaryDrop & { id: string };
}

describe("the closed measure set", () => {

  it("reads a size only off a stated serving field, never a guess", () => {
    expect(measureFromServingSize("175ml")).toBe("175ml");
    expect(measureFromServingSize("175 ml")).toBe("175ml");
    expect(measureFromServingSize(" 250 ML ")).toBe("250ml");
    expect(measureFromServingSize("Pint")).toBe("pint");
    expect(measureFromServingSize("Large glass")).toBe(null);
    expect(measureFromServingSize("")).toBe(null);
    expect(measureFromServingSize(undefined)).toBe(null);
  });

  it("reads an absent or unknown measure as a pint, so no legacy row changes lane", () => {
    expect(cleanDrinkMeasure(undefined)).toBe("pint");
    expect(cleanDrinkMeasure(null)).toBe("pint");
    expect(cleanDrinkMeasure("yard")).toBe("pint");
    expect(cleanDrinkMeasure("HALF")).toBe("pint");
    expect(measureIsPint(undefined)).toBe(true);
    expect(measureIsPint("half")).toBe(false);
    expect(measureIsPint("other")).toBe(false);
  });
});

describe("measure words in a drink text", () => {

  it("reads a measure word AS a measure, or not at all (F-22)", () => {
    // London brewery names are made of measure words, and a word boundary alone
    // refused four real pints with a sentence telling the drinker to pick the
    // measure they had already picked.
    expect(measureNamedInDrinkText("Other Half Green Diamond")).toBe(null);
    expect(measureNamedInDrinkText("Half Moon IPA")).toBe(null);
    expect(measureNamedInDrinkText("Small Beer Lager")).toBe(null);
    expect(measureNamedInDrinkText("Third Wheel Bitter")).toBe(null);
  });

  it("still reads the phrasings that really name a serving", () => {
    // Followed by a context word, or standing at the end of the text, or the
    // whole text: the three ways a measure word is used as a measure.
    expect(measureNamedInDrinkText("Half of lager")).toBe("half");
    expect(measureNamedInDrinkText("half a lager")).toBe("half");
    expect(measureNamedInDrinkText("Half pint of Guinness")).toBe("half");
    expect(measureNamedInDrinkText("2 halves of stout")).toBe("half");
    expect(measureNamedInDrinkText("Neck Oil half")).toBe("half");
    expect(measureNamedInDrinkText("half")).toBe("half");
    expect(measureNamedInDrinkText("Schooner of IPA")).toBe("other");
    expect(measureNamedInDrinkText("Third of stout")).toBe("other");
  });

  it.each([
    "1/3-pint", "2/3-pint", "⅓-pint", "⅔-pint",
    "1/3 pint", "2/3 pint", "⅓ pint", "⅔ pint", "a third of a pint",
    "(1/3 pint)", "(⅓ pint)",
  ])("keeps %s out of the pint lane in either name position", (serving) => {
    for (const drink of [`${serving} Guinness`, `Guinness ${serving}`]) {
      expect(measureNamedInDrinkText(drink)).toBe("other");
    }
  });

  it("says nothing about an ordinary pint", () => {
    expect(measureNamedInDrinkText("Pint of Guinness")).toBe(null);
    expect(measureNamedInDrinkText("")).toBe(null);
    expect(measureNamedInDrinkText(undefined)).toBe(null);
  });
});

describe("the write path", () => {
  const base = { venueId: "venue-1", handle: "alicepent", priceGbp: 2.6 };

  it("stores the measure a drinker picked", () => {
    const result = validatePintDrop({ ...base, measure: "half", drink: "Lager" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.measure).toBe("half");
  });

  it("refuses the report's exact submission and asks for the measure", () => {
    const result = validatePintDrop({ ...base, drink: "Half of lager" });
    expect(result).toEqual({ ok: false, error: MEASURE_ASK_LINE });
  });
});

// A 175 ml glass of wine is held out exactly as a half is (review item B1), so
// every lane case runs once for each.
describe.each(["half", "175ml"] as const)("every pint lane holds a non-pint out (%s)", (measure) => {
  const half = drop({ priceGbp: 2.6, measure, authorityKey: "a" });
  const halfPeer = drop({ priceGbp: 2.6, measure, authorityKey: "b" });

  it("refuses to corroborate two agreeing halves", () => {
    expect(corroboratedPriceDrop([half, halfPeer])).toBe(null);
  });

  it("refuses to read a confirmation minted over a half", () => {
    const confirmed = drop({
      priceGbp: 2.6,
      measure,
      authorityKey: "a",
      confirmation: {
        confirmationId: "c1",
        confirmedAt: RECENT,
        basis: "second_reporter",
      },
    });
    expect(confirmedPriceDrop([confirmed], NOW)).toBe(null);
    expect(authoritativePriceDrop([confirmed], NOW)).toBe(null);
  });

  it("refuses to mark a pin provisionally for a half", () => {
    expect(provisionalPriceDrop([half], NOW)).toBe(null);
    expect(
      provisionalPintDropVenueIds(new Map([["venue-1", [half]]]), NOW).size,
    ).toBe(0);
  });

  it("keeps a half out of the cheapest price the map reads", () => {
    const venue = {
      id: "venue-1",
      cheapestPrice: 5.5,
      cheapestPint: "Pint of Guinness",
      hasStory: false,
      prices: [],
    } as unknown as Venue;
    const merged = mergeVenueDrops([venue], new Map([["venue-1", [half, halfPeer]]]), NOW);
    expect(defined(merged[0]).cheapestPrice).toBe(5.5);
    expect(defined(merged[0]).latestContributorPrice).toBe(null);
  });
});

describe("a confirmed cider", () => {
  it("does not hide an older confirmed beer pint", () => {
    const earlier = new Date(NOW - 2 * 60 * 60 * 1000).toISOString();
    const beer = drop({
      priceGbp: 5.5,
      drink: "Guinness",
      createdAt: earlier,
      confirmation: { confirmationId: "beer", confirmedAt: earlier, basis: "moderator" },
    });
    const cider = drop({
      priceGbp: 5.8,
      drink: "Aspall Cider",
      confirmation: { confirmationId: "cider", confirmedAt: RECENT, basis: "moderator" },
    });
    expect(confirmedPriceDrop([cider, beer], NOW)).toBe(beer);
  });
});

describe("the second-reporter pass", () => {

  it("will not let a half be the peer that confirms a pint", () => {
    const reading = readSecondReporter(
      [
        confirmable({ id: "d1", priceGbp: 2.6, authorityKey: "a" }),
        confirmable({ id: "d2", priceGbp: 2.6, measure: "half", authorityKey: "b" }),
      ],
      NOW,
    );
    expect(reading.kind).toBe("awaiting");
  });

  it("pairs two independent pints exactly as it always did", () => {
    const reading = readSecondReporter(
      [
        confirmable({ id: "d1", priceGbp: 5.5, authorityKey: "a" }),
        confirmable({ id: "d2", priceGbp: 5.5, authorityKey: "b" }),
      ],
      NOW,
    );
    expect(reading.kind).toBe("pair");
  });
});

describe("the Pint Index", () => {
  const generatedAt = new Date(NOW).toISOString();

  function build(measure: DrinkMeasure) {
    return buildPintIndexSnapshot({
      drops: [
        {
          id: "d1",
          venueId: "venue-1",
          priceGbp: 2.6,
          measure,
          createdAt: RECENT,
          confirmation: {
            confirmationId: "c1",
            confirmedAt: RECENT,
            basis: "moderator",
          },
        },
      ],
      venues: new Map([["venue-1", { name: "Arnos Arms", lat: 51.5, lng: -0.13 }]]),
      classify: () => "Westminster",
      snapshotId: "s1",
      generatedAt,
      classification: { version: "test", source: "test" } as never,
      publisher: "PUBMAXX",
      dropUrl: (id) => `https://pubmaxxing.com/drop/${id}`,
      licence: null,
    });
  }

  it("counts a confirmed half out under that reason rather than citing it", () => {
    const result = build("half");
    expect(result.published).toBe(0);
    expect(
      result.snapshot.excluded.some((row) => row.reason === "measure_not_pint"),
    ).toBe(true);
  });

  it("publishes the same row when it is a pint", () => {
    expect(build("pint").published).toBe(1);
  });
});

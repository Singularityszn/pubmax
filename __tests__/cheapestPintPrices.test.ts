import { describe, expect, it, vi } from "vitest";
import type { Route } from "playwright";

import { cheapestPintObservedDay, cheapestPintPubPath, readCheapestPintPub } from "@/lib/harvest/cheapestPint";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { buildCheapestPintPack, routeCheapestPintNavigation } from "../scripts/build_cheapestpint_prices.mjs";
import { indexCandidates, venueCandidates } from "../scripts/build_guinndex_prices.mjs";
import { addListingSiteRows } from "../scripts/build_uk_price_bundle.mjs";

const READ_AT = "2026-12-05T12:00:00.000Z";

describe("cheapestPintObservedDay", () => {
  it("dates a printed age at the oldest day it can mean", () => {
    expect(cheapestPintObservedDay("3 days ago", READ_AT)).toBe("2026-12-01");
    expect(cheapestPintObservedDay("about 2 months ago", READ_AT)).toBe("2026-09-03");
    expect(cheapestPintObservedDay("9 months ago", READ_AT)).toBe("2026-01-29");
    expect(cheapestPintObservedDay("about 1 year ago", READ_AT)).toBe("2025-09-02");
    expect(cheapestPintObservedDay("over 2 years ago", READ_AT)).toBe("2024-02-28");
    expect(cheapestPintObservedDay("almost 2 years ago", READ_AT)).toBe("2024-12-03");
    expect(cheapestPintObservedDay("about 5 hours ago", READ_AT)).toBe("2026-12-04");
  });

  it("refuses an age it cannot read", () => {
    expect(cheapestPintObservedDay("Old", READ_AT)).toBeNull();
    expect(cheapestPintObservedDay(null, READ_AT)).toBeNull();
    expect(cheapestPintObservedDay("recently", READ_AT)).toBeNull();
  });
});

describe("readCheapestPintPub", () => {
  it("takes only a named pint with its own printed age, outside a happy hour or day deal, including an exact price below £2", () => {
    expect(
      readCheapestPintPub(
        [
          { label: "Guinness", price: "£7.67", age: "about 2 months ago", happyHour: false },
          { label: "Wainwright", price: "£4.86", age: null, happyHour: false },
          { label: "Carling", price: "£3.00", age: "3 days ago", happyHour: true },
          { label: "Strongbow Dark Fruit", price: "£5.20", age: "9 months ago", happyHour: false },
          { label: "Tennent's", price: "£1.69", age: "3 days ago", happyHour: false },
          { label: "+", price: "£3.60", age: "3 days ago", happyHour: false },
          { label: "Cask Club Monday/ Tuesday", price: "£3.50", age: "3 days ago", happyHour: false },
          { label: "Young's - Special", price: "£5.10", age: "3 days ago", happyHour: false },
        ],
        READ_AT,
      ),
    ).toEqual([
      { category: "beer", drinkLabel: "Guinness", servingSize: "Pint", priceGbp: 7.67, observedAt: "2026-09-03" },
      { category: "other", drinkLabel: "Strongbow Dark Fruit", servingSize: "Pint", priceGbp: 5.2, observedAt: "2026-01-29" },
      { category: "beer", drinkLabel: "Tennent's", servingSize: "Pint", priceGbp: 1.69, observedAt: "2026-12-01" },
      { category: "beer", drinkLabel: "Young's - Special", servingSize: "Pint", priceGbp: 5.1, observedAt: "2026-12-01" },
    ]);
  });

  it("builds a pub page path only from a plain pin id", () => {
    expect(cheapestPintPubPath("the-half-moon,-mile-end-road,-london,-e1-4aa,-uk")).toBe(
      "/pub/the-half-moon,-mile-end-road,-london,-e1-4aa,-uk",
    );
    expect(cheapestPintPubPath("../edit")).toBeNull();
    expect(cheapestPintPubPath("a/b")).toBeNull();
  });
});

describe("buildCheapestPintPack", () => {
  const grid = indexCandidates(
    venueCandidates({
      baseRows: [
        ["n1", "The Half Moon", "213 Mile End Road, London, E1 4AA", 51.52218, -0.045254, null],
        ["n2", "The Half Moon", "10 Herne Hill, London, SE24 9QR", 51.4536, -0.1004, null],
      ],
      slimRows: [],
    }),
  );
  const page = (path: string, name: string, address: string, lat: number, lng: number) => ({
    path,
    readAt: READ_AT,
    name,
    address,
    lat,
    lng,
    rows: [{ label: "Greene King IPA", price: "£3.50", age: "3 months ago", happyHour: false }],
  });

  it("matches a pub by its point, name and postcode, and holds back a pub no venue stands at", () => {
    const pack = buildCheapestPintPack(
      [
        page("/pub/the-half-moon,-e1-4aa", "The Half Moon", "213-223 Mile End Rd, London, E1 4AA, UK", 51.5222, -0.0453),
        // The same name, a mile from any PubMaxx pub of that name: never matched by name alone.
        page("/pub/the-half-moon,-n1-1aa", "The Half Moon", "1 Upper Street, London, N1 1AA, UK", 51.537, -0.103),
      ],
      grid,
      "https://www.cheapestpint.uk",
    );
    expect(pack.counts).toMatchObject({ pagesRead: 2, pricedPages: 2, matchedPubs: 1, rows: 1, unmatched: { "no-venue": 1 } });
    expect(pack.rows).toEqual([
      {
        venueId: "venue-uk-n1",
        venueName: "The Half Moon",
        sourceUrl: "https://www.cheapestpint.uk/pub/the-half-moon,-e1-4aa",
        category: "beer",
        drinkLabel: "Greene King IPA",
        servingSize: "Pint",
        priceGbp: 3.5,
        observedAt: "2026-08-03",
      },
    ]);
  });

  it("holds back a page whose operator has left the pub, even when it matches a venue", () => {
    const savoyGrid = indexCandidates(
      venueCandidates({ baseRows: [["w186004389", "The Savoy", "Regent Street, Swindon, SN1 1JL", 51.559653, -1.782328, null]], slimRows: [] }),
    );
    const savoy = page("/pub/the-savoy-(wetherspoon),-swindon,-sn1-1jl,-uk", "The Savoy (Wetherspoon)", "Swindon, SN1 1JL, UK", 51.559653, -1.782328);
    const kept = { ...savoy, path: "/pub/the-savoy,-swindon,-sn1-1jl,-uk" };
    const pack = buildCheapestPintPack([savoy, kept], savoyGrid, "https://www.cheapestpint.uk");
    expect(pack.rows.map((row) => row.sourceUrl)).toEqual(["https://www.cheapestpint.uk/pub/the-savoy,-swindon,-sn1-1jl,-uk"]);
  });
});

describe("addListingSiteRows for Cheapest Pint", () => {
  it("drops a price read before the pub's operator left it, and keeps a later one", () => {
    const pushed: UkPriceBundleRow[] = [];
    const report = { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0, droppedBeforeOperatorChange: 0 };
    const row = (observedAt: string) => ({
      venueId: "venue-60y3sa",
      sourceUrl: "https://www.cheapestpint.uk/pub/the-coronet,-holloway-road,-london,-uk",
      category: "beer",
      drinkLabel: "Carling",
      servingSize: "Pint",
      priceGbp: 2.78,
      observedAt,
    });
    addListingSiteRows([row("2023-02-27"), row("2023-12-10"), row("2024-03-01")], {
      listing: { sourceId: "cheapestpint-uk", publisher: "Cheapest Pint" },
      owners: new Map(),
      servedRefs: new Set(),
      leftDays: new Map([["venue-60y3sa", "2023-12-10"]]),
      push: (pushedRow) => pushed.push(pushedRow),
      report,
    });
    expect(pushed.map((pushedRow) => pushedRow.observedAt)).toEqual(["2024-03-01"]);
    expect(report.droppedBeforeOperatorChange).toBe(2);
  });
});


describe("Cheapest Pint navigation fence", () => {
  it("does not fetch a redirect to a refused same-host path", async () => {
    const fetch = vi.fn().mockResolvedValue({ status: () => 302, headers: () => ({ location: "/edit/example" }) });
    const abort = vi.fn().mockResolvedValue(undefined);
    const fulfill = vi.fn();
    const route = { request: () => ({ url: () => "https://www.cheapestpint.uk/pub/a" }), fetch, abort, fulfill } as unknown as Route;
    await routeCheapestPintNavigation(route);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(expect.objectContaining({ maxRedirects: 0 }));
    expect(abort).toHaveBeenCalled();
    expect(fulfill).not.toHaveBeenCalled();
  });

  it("follows an allowed redirect only after validating its destination", async () => {
    const final = { status: () => 200, headers: () => ({}) };
    const fetch = vi.fn().mockResolvedValueOnce({ status: () => 302, headers: () => ({ location: "/pub/b" }) }).mockResolvedValueOnce(final);
    const abort = vi.fn();
    const fulfill = vi.fn().mockResolvedValue(undefined);
    const route = { request: () => ({ url: () => "https://www.cheapestpint.uk/pub/a" }), fetch, abort, fulfill } as unknown as Route;
    await routeCheapestPintNavigation(route);
    expect(fetch).toHaveBeenNthCalledWith(2, expect.objectContaining({ url: "https://www.cheapestpint.uk/pub/b", maxRedirects: 0 }));
    expect(fulfill).toHaveBeenCalledWith({ response: final });
    expect(abort).not.toHaveBeenCalled();
  });
});

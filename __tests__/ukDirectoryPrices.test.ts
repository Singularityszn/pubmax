import { describe, expect, it } from "vitest";
import { directoryMenuIndex, directoryPriceRows } from "@/lib/harvest/directoryListings";
import whoozGot from "@/data/uk_prices/whoozgot.json";
import uniPints from "@/data/uk_prices/unipints.json";
import { addListingSiteRows } from "../scripts/build_uk_price_bundle.mjs";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";
import { readHarvestOverlayPrices } from "@/lib/harvestOverlayPrices.server";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";

describe("UK directory prices", () => {
  it("shows both reviewed directories when the Butlers Wharf map pin opens the existing pub", async () => {
    const id = "venue-ox29s4";
    const updates = await curatedVenuePriceUpdatesFor({ id, prices: [] });
    const drinks = updates?.drink ?? [];
    expect(drinks).toEqual(expect.arrayContaining([
      expect.objectContaining({ drinkName: "Lager", priceGbp: 5, servingSize: "Pint", source: expect.objectContaining({ label: "PubWatch UK" }) }),
      expect.objectContaining({ drinkName: "Rosy G", priceGbp: 6.5, source: expect.objectContaining({ label: "London Pint Finder" }) }),
      expect.objectContaining({ drinkName: "PRAVHA", priceGbp: 5.95, source: expect.objectContaining({ label: "Pint Prices" }) }),
    ]));
    const { byVenue } = await ukPriceBundleRowsByVenue();
    expect(byVenue.has("venue-uk-n264796527")).toBe(false);
    expect(drinks.every((drink) => drink.venueKey === id)).toBe(true);
  });

  it.each([
    ["unipints-uk", "UniPints", "https://www.unipints.com/pubs/the-golden-beam", "/admin"],
    ["whoozgot-uk", "WhoozGot", "https://whoozgot.com/venue/the-paramount", "/api/bars"],
  ])("rejects off-site and restricted addresses while importing %s", (sourceId, publisher, url, forbidden) => {
    const results: UkPriceBundleRow[] = [];
    const report = { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 };
    const pages = [
      url, url.replace("https:", "http:"), new URL(forbidden, url).href,
      new URL("/%61pi/drinks", url).href, "https://unrelated.example/pubs/example",
    ];
    addListingSiteRows(pages.map((sourceUrl) => ({
      venueId: "venue-test", category: "beer", drinkLabel: "Bud Light", servingSize: "Pint",
      observedAt: "2026-08-16", priceGbp: 1.99, sourceUrl,
    })), {
      owners: new Map(), servedRefs: new Set(), report,
      listing: { sourceId, publisher }, push: (row) => results.push(row),
    });
    expect(results.map((row) => row.sourceUrl)).toEqual([url]);
    expect(report.droppedRefusedHost).toBe(4);
  });

  it("uses the published Golden Beam full pint on the map and the pub menu", async () => {
    const id = "venue-lds-18lkfa6";
    const { byVenue } = await ukPriceBundleRowsByVenue();
    expect(currentBaseListedPint(byVenue.get(id) ?? [])).toMatchObject({
      drinkLabel: "Bud Light", priceGbp: 1.99, servingSize: "Pint", publisher: "Pintchecker",
      observedAt: "2026-12-27", sourceUrl: "https://pintchecker.co.uk/venue/5713",
    });
    const updates = await curatedVenuePriceUpdatesFor({ id, prices: [] });
    expect(updates?.drink).toContainEqual(expect.objectContaining({
      drinkName: "Bud Light", priceGbp: 1.99, servingSize: "Pint", lane: "publisher",
    }));
  });

  it("shows the stated alcohol-free category without promoting it to beer", async () => {
    const updates = await curatedVenuePriceUpdatesFor({ id: "venue-lds-khovpd", prices: [] });
    expect(updates?.drink).toContainEqual(expect.objectContaining({
      drinkName: "Tropicous Alcohol-Free", category: "alcohol-free", priceGbp: 4.25, servingSize: "Pint",
    }));
  });

  it("shows a WhoozGot pint on the matching base pub", async () => {
    const result = await readHarvestOverlayPrices("venue-uk-w158602247");
    expect(result.drinkMenu).toContainEqual(expect.objectContaining({
      name: "Robinsons Smooth", category: "beer", servingSize: "Pint", priceGbp: 4.3,
    }));
  });

  it("keeps the Leeds pints after an address correction and excludes retired and replacement businesses", () => {
    const prices = directoryPriceRows(uniPints, uniPints.sourceId);
    const victoria = prices.filter(row => row.venueName === "Victoria Social");
    expect(victoria).toHaveLength(4);
    expect(victoria.every(row => row.venueId === "venue-lds-1f22t9c")).toBe(true);
    expect(directoryPriceRows(whoozGot, whoozGot.sourceId).some(row => row.venueId === "venue-bhm-m8q2cy")).toBe(false);
    const oldBusiness = { ...victoria[0]!, venueId: "venue-dur-n4gbj0" };
    expect(directoryPriceRows({ ...uniPints, rows: [oldBusiness] }, uniPints.sourceId)).toEqual([]);
  });

  it("binds the price, day, measure and drink to the reviewed owner", () => {
    const index = directoryMenuIndex([uniPints]);
    // The newer branch menu now supersedes this observation in the public bundle.
    const rows: UkPriceBundleRow[] = [];
    addListingSiteRows(directoryPriceRows(uniPints, uniPints.sourceId), {
      owners: new Map(), servedRefs: new Set(),
      report: { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 },
      listing: { sourceId: uniPints.sourceId, publisher: uniPints.source }, push: row => rows.push(row),
    });
    const row = rows.find(item => item.venueId === "venue-lds-18lkfa6" && item.drinkLabel === "Bud Light")!;
    expect(row).toMatchObject({ publisher: "UniPints", observedAt: "2026-08-16", priceGbp: 1.99, servingSize: "Pint" });
    expect(index.matches(row)).toBe(true);
    for (const change of [
      { venueId: "venue-lds-khovpd" }, { drinkLabel: "Budweiser" }, { servingSize: "Half pint" },
      { priceGbp: 1.49 }, { observedAt: "2026-12-20" }, { sourceUrl: "https://www.unipints.com/pints/ale" },
      { publisher: "WhoozGot" }, { lane: "estimate" as const }, { standing: "estimate" as const },
    ]) expect(index.matches({ ...row, ...change })).toBe(false);
  });

  it("refuses a different pack, a missing age or an unusable branch receipt", () => {
    const { sourceId } = uniPints;
    expect(directoryPriceRows({ ...uniPints, sourceId: "whoozgot-uk" }, sourceId)).toEqual([]);
    const fact = uniPints.rows[0]!;
    for (const change of [
      { readAt: "invalid" }, { observedAt: "2027-01-01" }, { checkedAge: "" }, { servingSize: "" },
      { sourceUrl: "https://www.unipints.com/search" }, { sourceUrl: "https://www.unipints.com/" },
      { sourceUrl: "https://www.unipints.com/pubs/the-fenton?extra" }, { priceGbp: 0 },
    ]) expect(directoryPriceRows({ ...uniPints, rows: [{ ...fact, ...change }] }, sourceId)).toEqual([]);
  });
});

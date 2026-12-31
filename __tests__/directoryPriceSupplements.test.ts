import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { directoryPriceRows } from "@/lib/harvest/directoryListings";
import { isReviewedGapRead, listingPackRows, pubWatchPageAdditions } from "@/lib/harvest/listingPackRows";
import { isPubWatchMenuWine, publishablePubWatchRows } from "@/lib/harvest/pubwatch";
import { isClubMenuPrice } from "@/lib/ukBaseClubs";

function pack(name: string) {
  return JSON.parse(readFileSync("data/uk_prices/" + name + ".json", "utf8"));
}

it("reads a pub from a county link and keeps the report date from its town", () => {
  const rows = directoryPriceRows(pack("pint_tracker_ni"), "pint-tracker-ni");
  expect(rows).toContainEqual(expect.objectContaining({
    venueId: "venue-uk-n10013233543", sourceUrl: "https://www.pinttracker.com/pubs/balnamore",
    drinkLabel: "Guinness", servingSize: "Pint", priceGbp: 4.6, observedAt: "2026-12-27T00:01:03.807Z",
  }));
});

it("keeps both Waverley glasses even when the page has no headline pint", () => {
  const rows = directoryPriceRows(pack("london_pint_finder"), "london-pint-finder");
  const drinks = rows.filter((row) => row.venueId === "venue-uk-w1267662909");
  expect(drinks).toEqual(expect.arrayContaining([
    expect.objectContaining({ category: "wine", drinkLabel: "House wine", servingSize: "Glass", priceGbp: 9.5 }),
    expect.objectContaining({ category: "soft-drink", drinkLabel: "Soft drink", servingSize: "Glass", priceGbp: 9.5 }),
  ]));
});

it("retains the pub observation time and the published age of an older Belfast pint", () => {
  const rows = directoryPriceRows(pack("pint_tracker_ni"), "pint-tracker-ni");
  expect(rows).toContainEqual(expect.objectContaining({
    venueId: "venue-uk-n14467439919", sourceUrl: "https://www.pinttracker.com/cheapest-pint/belfast",
    drinkLabel: "Guinness", servingSize: "Pint", priceGbp: 6, observedAt: "2024-10-12T22:02:43.756Z",
    overOneYear: true, checkedAge: "Sent in 12 Oct 2024",
  }));
});

it("keeps the dated Guinness quote on the Peterborough branch", () => {
  const rows = listingPackRows(pack("guinndex"), pack("guinndex_gaps"));
  expect(rows).toContainEqual(expect.objectContaining({
    venueId: "venue-uk-w1582106548", sourceUrl: "https://guinndex.co.uk/pub/the-fayre-spot-peterborough",
    drinkLabel: "Guinness", servingSize: "Pint", priceGbp: 5.25, observedAt: "2026-04-11T14:31:16.789Z",
  }));
});

it("keeps the six year-end Guinness reports separate from the Dungannon page read", () => {
  const gaps = pack("guinndex_gaps");
  const rows = listingPackRows(pack("guinndex"), gaps);
  for (const [venueId, slug, priceGbp, observedAt] of [
    ["venue-uk-w326328749", "the-bunch-of-grapes-london-city-of-london", 7.9, "2026-12-30T11:01:43.896Z"],
    ["venue-uk-w166109853", "tailors-eating-house-cheltenham", 7.05, "2026-12-30T19:22:18.932Z"],
    ["venue-uk-n9814153454", "the-holland-inn-holyhead", 4.5, "2026-12-28T15:25:37.514Z"],
    ["venue-uk-n6290793223", "greyfriars-cocktail-bar-perth", 4.9, "2026-12-31T00:38:35.041Z"],
    ["venue-uk-w591189448", "the-boathouse-shrewsbury", 6.3, "2026-12-28T21:43:01.902Z"],
    ["venue-uk-w169250289", "the-boat-inn-pub-rugby", 5.8, "2026-12-28T19:05:09.091Z"],
    ["venue-uk-w684542220", "forbes-bar-dungannon", 5.66, "2026-12-31T18:10:06.535Z"],
  ] as const) {
    const branch = rows.filter((row) => row.venueId === venueId);
    const readOnly = slug === "forbes-bar-dungannon";
    expect(branch).toEqual([expect.objectContaining({
      sourceUrl: `https://guinndex.co.uk/pub/${slug}`, drinkLabel: "Guinness", priceGbp, observedAt,
      london: venueId === "venue-uk-w326328749", priceSource: readOnly ? null : "crowdsourced",
      servingSize: "Pint", originalServing: null, sizeBasis: "user-default-pint", assumedPint: true,
    })]);
    const [report] = branch;
    if (!report) throw new Error(`Missing Guinness report for ${venueId}`);
    expect(report.dateBasis).toBe(readOnly ? "read" : undefined);
    expect(isReviewedGapRead(report)).toBe(readOnly);
    expect(Date.parse(observedAt)).toBeLessThanOrEqual(Date.parse(gaps.readAt));
  }
});

it("keeps the two Tank & Paddle branches and their undated Guinness reads distinct", () => {
  const gaps = pack("guinndex_gaps");
  const rows = listingPackRows(pack("guinndex"), gaps);
  for (const [venueId, slug, priceGbp, observedAt] of [
    ["venue-uk-n259248888", "tank-and-paddle-minster", 7.8, "2026-12-28T11:47:24.700Z"],
    ["venue-uk-n2979737106", "tank-and-paddle-bishopsgate", 7.55, "2026-12-28T11:47:15.450Z"],
  ] as const) {
    const branch = rows.filter((row) => row.venueId === venueId);
    expect(branch).toEqual([expect.objectContaining({
      sourceUrl: `https://guinndex.co.uk/pub/${slug}`, drinkLabel: "Guinness", priceGbp, observedAt,
      priceSource: "stonegate_api", dateBasis: "read", servingSize: "Pint", originalServing: null,
      sizeBasis: "user-default-pint", assumedPint: true,
    })]);
    expect(Date.parse(observedAt)).toBeLessThanOrEqual(Date.parse(gaps.readAt));
  }
});

it("keeps the Barnsley pint and excludes conditional and nightclub prices", () => {
  const rows = listingPackRows(pack("pubexchange"), pack("pubexchange_gaps"));
  expect(rows).toContainEqual(expect.objectContaining({
    venueId: "venue-uk-w320654789", sourceUrl: "https://thepubexchange.com/pubs/bar-ruelle-barnsley",
    drinkLabel: "Cask ale", priceGbp: 4, servingSize: "Pint", observedAt: "2026-11-04",
  }));
  expect(rows).not.toContainEqual(expect.objectContaining({
    sourceUrl: "https://thepubexchange.com/pubs/southsider-edinburgh", drinkLabel: "Birra Moretti", priceGbp: 3.65,
  }));
  const club = { venueId: "venue-uk-n5832926287", sourceUrl: "https://thepubexchange.com/pubs/cruz-101" };
  expect(rows).not.toContainEqual(expect.objectContaining(club));
  expect(isClubMenuPrice({ ...club, name: "Cruz 101", lane: "listing-site", publisher: "The Pub Exchange",
    priceGbp: 5, drinkLabel: "Guinness", servingSize: "Pint", menuOnly: true })).toBe(false);
});

it.each([
  ["pubwatch_south_east", "venue-uk-w790871427", "Pale Ale & IPA", 4, "2026-10-19"],
  ["pubwatch_wales", "venue-uk-w1372243038", "Cider", 4.4, "2026-12-15"],
] as const)("keeps the extra serving on its existing %s page", (file, venueId, drinkLabel, priceGbp, observedAt) => {
  const rows = listingPackRows(pack(file), pack(file + "_gaps"));
  expect(rows).toContainEqual(expect.objectContaining({ venueId, drinkLabel, priceGbp, observedAt, servingSize: "Pint" }));
});

it("adds a missing cider to the existing Winchester page", () => {
  const rows = pubWatchPageAdditions(pack("pubwatch_south_east"), pack("pubwatch_revisits"));
  expect(rows).toContainEqual(expect.objectContaining({
    venueId: "venue-uk-n746304644", drinkLabel: "Cider", priceGbp: 6.3, observedAt: "2026-09-09", servingSize: "Pint",
  }));
});

it("keeps the printed small glass without inventing a millilitre measure", () => {
  const wines = pack("pubwatch_menu_wines");
  const wine = wines.rows.find((row: { venueId: string; drinkLabel: string }) =>
    row.venueId === "venue-uk-n5629018858" && row.drinkLabel === "Merlot (Chile)");
  expect(wine).toMatchObject({ priceGbp: 6.5, servingSize: "small", printedMeasure: "small glass", observedAt: "2026-12-15" });
  expect(isPubWatchMenuWine(wine, wines.readAt)).toBe(true);
  expect(publishablePubWatchRows([wine])).toEqual([]);
});

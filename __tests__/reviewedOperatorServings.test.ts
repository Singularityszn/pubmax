import { expect, it } from "vitest";
import { isRecordedPintPrice, listedBeerPintRow } from "@/lib/beerPintServing";
import { isValidUkPriceBundleRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { namedBundleMenuUpdates, venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";

const aperitivo = "https://laperitivoliverpool.co.uk/wp-content/uploads/2025/08/Lap_DrinksMenu_April2025.pdf";

function reading(
  venueId: string, sourceUrl: string, category: UkPriceBundleRow["category"], drinkLabel: string,
  priceGbp: number, servingSize = "Not stated",
): UkPriceBundleRow {
  return {
    name: "Operator drink", basis: null, sampleSize: null, lane: "site-harvest", standing: "listed", observedAt: "2026-12-25",
    venueId, sourceUrl, category, drinkLabel, servingSize, priceGbp, menuOnly: true,
    publisher: new URL(sourceUrl).hostname.replace(/^www\./, ""),
  };
}

const balls = "https://ballsbrothersaustinfriars.co.uk/wp-content/uploads/Austin-Friars-Drinks-Booklet-City-2026-1.pdf";
const penny = "https://pennylanenottingham.com/wp-content/uploads/2026/07/drinks-V6-2.pdf";
const mayfield = "https://themayfieldseamer.co.uk/images/menus/67838_Mayfield_Drinks_Menu_MAY26_v2.pdf";
const listed = [
  reading("venue-uk-n4238118004", mayfield, "alcohol-free", "Tropica-No", 9.5),
  reading("venue-uk-n2198889192", penny, "alcohol-free", "Mojito", 6.5),
  reading("venue-uk-n2198889192", penny, "alcohol-free", "Margarita", 6.5),
  reading("venue-uk-n5284195126", "https://www.dreeltavern.co.uk/DRINKSMay25.pdf", "alcohol-free", "Mayjito", 7),
  reading("venue-uk-n5284195126", "https://www.dreeltavern.co.uk/DRINKSMay25.pdf", "alcohol-free", "Feragaia", 3.4),
  reading("venue-uk-n298851585", "https://thelabcambridge.com/wp-content/uploads/2022/07/TheLab_OnlineMenu.pdf", "alcohol-free", "PEGASUS", 6.5),
  reading("venue-uk-n298851585", "https://thelabcambridge.com/wp-content/uploads/2022/07/TheLab_OnlineMenu.pdf", "alcohol-free", "OPHELIA", 6.5),
  reading("venue-uk-w1382889062", "https://northstarshishalounge.co.uk/menu/", "coffee", "Arabic Coffee", 4),
  reading("venue-uk-n4508695278", aperitivo, "coffee", "Latte Fredo", 3),
];

it.each(listed)("retains $drinkLabel only on the operator's own menu", (row) => {
  expect(venueDisplayMenuUpdates([row]).map((item) => item.drinkName)).toEqual([row.drinkLabel]);
  expect(venueDisplayMenuUpdates([{ ...row, venueId: "elsewhere" }])).toEqual([]);
  expect(venueDisplayMenuUpdates([{ ...row, sourceUrl: row.sourceUrl + "?other" }])).toEqual([]);
  expect(venueDisplayMenuUpdates([{ ...row, drinkLabel: row.drinkLabel + " with rum" }])).toEqual([]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
});

it("keeps the printed price of a pitcher separate from a pint or a numbered column", () => {
  const row = reading("venue-uk-n4508695278", aperitivo, "beer", "Stella Artois", 12.5, "Pitcher");
  expect(isValidUkPriceBundleRow(row)).toBe(true);
  expect(venueDisplayMenuUpdates([row])).toMatchObject([{ drinkName: "Stella Artois", servingSize: "Pitcher" }]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
  expect(isRecordedPintPrice(row)).toBe(false);
  expect(listedBeerPintRow(row)).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, priceColumn: 1 })).toBe(false);
});

it("keeps the published names of two wines and the shooter price at Austin Friars", () => {
  const account = "venue-uk-n3320744028";
  for (const [label, price] of [["“Salamandre”, Chateau Saint-Cyrgues", 38], ["`AWAKE` Bianco, The Wine Love", 34]] as const) {
    const { menuOnly, ...wine } = reading(account, balls, "wine", label, price, "Bottle");
    expect(menuOnly).toBe(true);
    expect(venueDisplayMenuUpdates([wine]).map((item) => item.drinkName)).toEqual([label]);
    expect(venueDisplayMenuUpdates([{ ...wine, venueId: "elsewhere" }])).toEqual([]);
  }
  const shot = reading(account, balls, "shot", "Baby Guinness", 6, "Shooter");
  expect(isValidUkPriceBundleRow(shot)).toBe(true);
  expect(venueDisplayMenuUpdates([shot])).toMatchObject([{ drinkName: "Baby Guinness", servingSize: "Shooter" }]);
  expect(isRecordedPintPrice(shot)).toBe(false);
  expect(namedBundleMenuUpdates([shot])).toEqual([]);
});

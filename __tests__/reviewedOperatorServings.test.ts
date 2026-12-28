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
const elios = "https://eliosedinburgh.com/assets/elios-drinks-menu.pdf";
const hellidon = "https://redlionathellidon.co.uk/wp21/wp-content/uploads/2026/06/THE-RED-LION-DRINKS-MENU-JUNE-2026.pdf";
const listed = [
  reading("venue-uk-n2153099992", elios, "alcohol-free", "Nojito", 6),
  reading("venue-uk-n2153099992", elios, "alcohol-free", "Thornless", 6),
  reading("venue-uk-n471965689", hellidon, "coffee", "Cappuccino/Latte/Flat White", 3.5),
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

const railway = "https://railwayarms.co.uk/wp-content/uploads/2022/12/RA-Price-Tariff-Dec-22.pdf";
const foresters = "https://www.the-foresters.com/wp-content/uploads/2022/10/Drinks-Menu-2021-2.pdf";
const cornerHouse = "https://www.thecornerhousepub.co/menus/drinks-menu.pdf";
const oldMill = "https://www.theoldmillnewforest.co.uk/files/documents/Upham%20Inns_Drinks_Village_AW2_Old%20Mill.pdf";
const casa = "https://casadelfuegobar.com/wp-content/uploads/2026/08/Fuego-Menu-8pp-A5-Jul-26-Singles-1.pdf";
const blackBull = "https://theblackbullsedbergh.co.uk/wp-content/uploads/2026/02/AA-Wine-List-Awards-2026.pdf";
const newnham = "https://oldhousenewnham.co.uk/wp-content/uploads/2026/10/Drinks-menu-October-2026.pdf";
const gloucester = "https://thepublican.pub/wp-content/uploads/2026/10/Publican-drinks-drinks.pdf";
const barry = "https://www.cozyvibes.co.uk/_files/ugd/af34bb_5ae7947abcaf4f78b6cb12d2e44a2dd8.pdf";
const burniston = "https://threejollysailors.co.uk/wp-content/uploads/2026/10/11818158760_ThreeJollySailors-menu_6pp-A4_v5.pdf";
const stanstead = "https://theredlion.net/app/uploads/2023/12/A3-Drinks-Price-List-Dec-23.pdf";

it.each([
  reading("venue-uk-n261743426", railway, "whisky", "Jack Daniel's", 3.2, "Std"),
  reading("venue-uk-n261743426", railway, "whisky", "Jack Daniel's", 6.4, "Large"),
  reading("venue-uk-n261743426", railway, "gin", "Gordons Dry Gin", 2.9, "Std"),
  reading("venue-uk-n261743426", railway, "rum", "Bacardi White Rum", 5.8, "Large"),
  reading("venue-uk-n261743426", railway, "vodka", "Vault Aperitivo Vodka", 3.2, "Std"),
  reading("venue-uk-n261743426", railway, "other", "Toffee Vodka Liqueur", 6.4, "Large"),
  reading("venue-uk-n261743426", railway, "wine", "Prosecco", 11, "Half bottle"),
  reading("venue-uk-n261743426", railway, "soft-drink", "Diet Coke", 0.9, "Splash"),
  reading("venue-uk-n261743426", railway, "cocktail", "Railway Spritz", 5, "Std"),
  reading("venue-uk-w223308982", foresters, "cocktail", "Pimms", 6, "Glass"),
  reading("venue-uk-w223308982", foresters, "cocktail", "Pimms", 18, "Jug"),
  reading("venue-uk-w223308982", foresters, "soft-drink", "Lemonade", 2, "8oz"),
  reading("venue-uk-w177964707", blackBull, "wine", "Edgar Brutler, Vinul Casei 2023, Transylvania, Romanian", 49, "1 litre"),
  reading("venue-uk-w956618291", oldMill, "gin", "Mermaid London Dry", 8.85, "Gin & tonic"),
  reading("venue-uk-w956618291", oldMill, "alcohol-free", "Tanqueray 0.0%", 7.35, "Gin & tonic"),
  reading("venue-cam-1ljdrs7", cornerHouse, "other", "English Breakfast", 4.5, "Pot"),
  reading("venue-cam-1ljdrs7", cornerHouse, "wine", "Vispo Allegro Prosecco", 6.25, "Quarter bottle"),
  reading("venue-uk-n6573433987", casa, "cocktail", "Classic Spanish Sangria", 20, "Carafe"),
  reading("venue-uk-n6573433987", casa, "vodka", "Grey Goose", 270, "Magnum"),
  reading("venue-uk-n6573433987", casa, "vodka", "Belvedere", 280, "1.75l"),
])("shows $drinkLabel by its printed $servingSize measure without inferring a standard pour", (row) => {
  expect(isValidUkPriceBundleRow(row)).toBe(true);
  expect(venueDisplayMenuUpdates([row])).toMatchObject([{ drinkName: row.drinkLabel, servingSize: row.servingSize }]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
  expect(isRecordedPintPrice(row)).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, category: "beer" })).toBe(false);
});

it.each([
  reading("venue-uk-w312959488", newnham, "gin", "Tanqueray No. Ten", 5.6, "Single"),
  reading("venue-uk-w312959488", newnham, "gin", "Tanqueray No. Ten", 11.2, "Double"),
  reading("venue-uk-w312959488", newnham, "wine", "Bottega Gold", 11.5, "20cl"),
  reading("venue-uk-w312959488", newnham, "wine", "Château Bastor-Lamontagne Sauternes", 28, "37.5cl"),
  reading("venue-uk-w312959488", newnham, "wine", 'Sandeman "Unfiltered" LBV 2016', 6, "75ml"),
  reading("venue-uk-n3749176295", gloucester, "wine", "Viura", 8.7, "250 (unit not stated)"),
  reading("venue-uk-n3749176295", gloucester, "soft-drink", "Coke", 3.5, "350ml"),
  reading("venue-uk-n806171946", burniston, "soft-drink", "Coke", 3.5, "16oz"),
  reading("venue-uk-n806171946", burniston, "soft-drink", "Coke", 4.5, "22oz"),
  reading("venue-uk-n806171946", burniston, "wine", "Jack Rabbit Prosecco", 25.95, "75cl Bottle"),
  reading("venue-uk-w312643833", stanstead, "soft-drink", "Still/Sparkling Water", 4.95, "750ml"),
  reading("venue-uk-w312643833", stanstead, "soft-drink", "Pepsi", 3, "Medium"),
  reading("venue-bhm-18aknsz", "https://www.thegreatbarrhotel.com/dine/", "wine", "D’AVENTO PINOT GRIGIO", 23.5, "75cl"),
  reading("venue-uk-w284422200", barry, "cocktail", "Sangria", 23, "Pitcher"),
])("retains the menu measure $servingSize for $drinkLabel without making it comparable", (row) => {
  expect(isValidUkPriceBundleRow(row)).toBe(true);
  expect(venueDisplayMenuUpdates([row])).toMatchObject([{ drinkName: row.drinkLabel, servingSize: row.servingSize }]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
  expect(isRecordedPintPrice(row)).toBe(false);
});

const morecambe = "https://johnnys-morecambe.com/wp-content/uploads/2022/07/WEB_JNY006_drink_V2.pdf";
const noels = "https://noelsbar.co.uk/wp-content/uploads/2026/07/Noels-Cocktail-2026-web_compressed.pdf";
const leeds = "https://napoleons-casinos.co.uk/the-casinos/leeds/food-and-drink/drinks-menu/";

it.each([
  reading("venue-uk-w971213611", morecambe, "beer", "FOSTERS", 3.4, "Pint"),
  reading("venue-uk-w971213611", morecambe, "other", "STRONGBOW DARK FRUITS", 11, "4 Pint Jug"),
  reading("venue-lds-fmcfis", leeds, "other", "CARLING SHANDY", 5, "Pint"),
  reading("venue-lds-pvpq9q", "https://no14northlane.co.uk/wp-content/uploads/2026/03/Wine-List-new-2026.pdf",
    "wine", "Rosé Spumante, Lunetta", 11.5, "200ml"),
  reading("venue-bhm-1cnswoa", noels, "coffee", "Latte / Cappuccino", 4),
  reading("venue-bhm-1cnswoa", noels, "whisky", "Jamesons", 11, "50ml"),
  reading("venue-uk-w103835230", "https://www.cavellscafebar.com/menu-1", "coffee", "Espresso", 2.5, "2oz"),
])("only shows $drinkLabel on the menu at its own venue", (row) => {
  expect(venueDisplayMenuUpdates([row])).toMatchObject([{ drinkName: row.drinkLabel, servingSize: row.servingSize }]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
  expect(isRecordedPintPrice(row)).toBe(false);
  expect(listedBeerPintRow(row)).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, menuOnly: undefined })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, venueId: "venue-uk-w217467900" })).toBe(false);
});

it.each([
  reading("venue-lds-fmcfis", leeds, "alcohol-free", "NO-MOJITO", 4, "Mocktail"),
  reading("venue-uk-w103835230", "https://www.cavellscafebar.com/menu-1", "coffee", "Coffee & Cream", 3.5, "small"),
])("checks the section and source of $drinkLabel before displaying the price", (row) => {
  expect(venueDisplayMenuUpdates([row])).toHaveLength(1);
  expect(venueDisplayMenuUpdates([{ ...row, venueId: "venue-uk-w217467900", sourceUrl: aperitivo }])).toEqual([]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
});

it("keeps a separately priced beer pint at the Leeds bar comparable", () => {
  const beer = { ...reading("venue-lds-fmcfis", leeds, "beer", "WORTHINGTONS", 4.8, "Pint"), menuOnly: undefined };
  expect(isValidUkPriceBundleRow(beer)).toBe(true);
  expect(isRecordedPintPrice(beer)).toBe(true);
  expect(namedBundleMenuUpdates([beer])).toHaveLength(1);
});

it("shows both d’A bottles only from the reviewed Corner House wine list", () => {
  for (const [label, price] of [["d’A Viognier", 27.5], ["d’A Malbec", 28.5]] as const) {
    const wine = reading("venue-cam-1ljdrs7", cornerHouse, "wine", label, price, "Bottle");
    expect(venueDisplayMenuUpdates([wine]).map((item) => item.drinkName)).toEqual([label]);
    expect(venueDisplayMenuUpdates([{ ...wine, venueId: "another-venue" }])).toEqual([]);
    expect(venueDisplayMenuUpdates([{ ...wine, sourceUrl: oldMill }])).toEqual([]);
    expect(namedBundleMenuUpdates([wine])).toEqual([]);
  }
});

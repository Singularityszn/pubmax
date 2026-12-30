import { expect, it } from "vitest";
import { venueMenuNote } from "@/lib/menuTerms";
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
  reading("venue-3c9n8b", "https://ballsbrothersminstercourt.co.uk/wp-content/uploads/Minster-Court-Drinks-Booklet-City-2026-2.pdf",
    "alcohol-free", "Cos-NO-Politan", 10),
  reading("venue-cam-1ljdrs7", "https://www.thecornerhousepub.co/menus/drinks-menu.pdf",
    "coffee", "Affogato", 6.5),
  reading("venue-uk-n12349017101", "https://thethinwhiteduke.london/bar-menu",
    "alcohol-free", "Raicho", 10),
  reading("venue-uk-n1711651527", "https://benchbistrobar.co.uk/wp-content/uploads/2024/10/Drinks-menu-2024.pdf",
    "coffee", "Boozy Coffee - Cherry & Vanilla Flat White", 7.5),
  reading("venue-uk-n3979754020", "https://www.wallop.me.uk/drinks-menu",
    "coffee", "irish coffee", 8),
  reading("venue-uk-n5842406751", "https://www.one-20.co.uk/wp-content/uploads/2026/04/Table-Wine-List-2026-Website-2.pdf",
    "wine", "‘ Belle Epoque Rose ’ 2012, by Perrier-Jouet 12%", 390),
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

it("retains menu-only rows at their own venue, with the published source and label", () => {
  expect(venueDisplayMenuUpdates(listed).map((item) => item.drinkName)).toEqual(listed.map((row) => row.drinkLabel));
  expect(venueDisplayMenuUpdates(listed.flatMap((row) => [
    { ...row, venueId: "elsewhere" },
    { ...row, sourceUrl: row.sourceUrl + "?other" },
    { ...row, drinkLabel: row.drinkLabel + " with rum" },
  ]))).toEqual([]);
  expect(namedBundleMenuUpdates(listed)).toEqual([]);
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
    const bottle = reading(account, balls, "wine", label, price, "Bottle");
    expect(venueDisplayMenuUpdates([bottle])).toMatchObject([{ drinkName: label, menuOnly: true }]);
    expect(namedBundleMenuUpdates([bottle])).toEqual([]);
    const wine = { ...bottle, menuOnly: undefined };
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
  reading("venue-uk-n806171946", burniston, "soft-drink", "Short Draft Mixer Dash", 1, "Dash"),
  reading("venue-uk-n806171946", burniston, "soft-drink", "Long Draft Mixer Dash", 1.5, "Dash"),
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

const craswallList = "https://static1.squarespace.com/static/60282abe95d3831c8dd4aced/t/6aadbea0ebacdc5f43ce8795/1789771424107/Updated%2BDrinks%2BMenu%2B%281%29.pdf";
const boxingHareList = "https://static1.squarespace.com/static/5c6a86d57fdcb81f0e8e3569/t/688a4c7c271c40687881b072/1753894012819/10.png";
const georgeStreet = "https://www.slugandlettuce.co.uk/bars/edinburgh-george-street/menus";
const edinburghBar = "venue-uk-n2100296385";

it.each([
  reading("venue-uk-w211193269", craswallList, "beer", "Butty Bach Wye Valley Brewery, Herefordshire, 4.5%", 5.5, "Pint"),
  reading("venue-uk-w211193269", craswallList, "other", "Gasping Goose Cider, Medium Dry Newton Court, Leominster, 4.8%", 6, "Pint"),
  reading("venue-uk-w1364461483", boxingHareList, "wine", "Trebbiano, Ponte Pietra, Veneto, Italy 2024", 19, "500ml carafe"),
  reading(edinburghBar, georgeStreet, "cocktail", "Mojito", 13.75),
  reading(edinburghBar, georgeStreet, "alcohol-free", "ELDERFLOWER FIZZ", 7.45),
  reading(edinburghBar, georgeStreet, "shot", "Lip Sharer (Tequila Rose)", 23, "6 shots"),
])("retains the printed $drinkLabel amount on its menu without ranking it", (row) => {
  expect(isValidUkPriceBundleRow(row)).toBe(true);
  expect(venueDisplayMenuUpdates([row])).toMatchObject([{ drinkName: row.drinkLabel, priceGbp: row.priceGbp }]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
  expect(listedBeerPintRow(row)).toBe(false);
  expect(isRecordedPintPrice(row)).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, menuOnly: undefined })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, venueId: "venue-uk-w884349986" })).toBe(false);
});

it("keeps the George Street wine glass separate from the cocktail discount", () => {
  const wine = reading(edinburghBar, georgeStreet, "wine", "Calaveras Verdejo Viura Blanco", 5.6, "175ml");
  const glass = { ...wine, menuOnly: undefined };
  expect(isValidUkPriceBundleRow(glass)).toBe(true);
  expect(namedBundleMenuUpdates([glass])).toMatchObject([{ priceGbp: 5.6, servingSize: "175ml" }]);
  expect(isValidUkPriceBundleRow({ ...glass, category: "cocktail" })).toBe(false);
});

const letchworth = "https://chezburtonwaitingroom.com/wine-list/";
const swordDesserts = "https://www.theswordinnhand.co.uk/assets/img/dessert-menu-october-2026.png";

it.each([
  reading("venue-uk-w884349986", letchworth, "wine", "PROSECCO BRUT, RUGGERI, ITALY", 10.5, "200ml"),
  reading("venue-uk-w1272117720", "https://grouseandale.com/wp-content/uploads/GA-wine-list.pdf",
    "wine", "Pinot Grigio, Floria, Venezie, Italy", 6.15, "175ml"),
  reading("venue-uk-w1076489846", "https://www.thebushinnmorwenstow.com/menu",
    "wine", "Pure Prosecco Extra Brut, Italy", 8.5, "20cl mini"),
  reading("venue-uk-w675202280", "https://www.redlioncheveley.com/menu", "coffee", "Liqueur Coffee", 9),
  reading("venue-uk-w533356969", "https://www.walnuttreeworlington.co.uk/assets/walnut-breaky-for-pdf-postld-2024.pdf",
    "coffee", "Decaff", 3.25),
  reading("venue-uk-n400789627", swordDesserts, "coffee", "The Sword Inn Hand Irish Coffee", 12),
  reading("venue-uk-n400789627", swordDesserts, "coffee", "Liqueur Coffee", 9),
  reading("venue-uk-w1080938531", "https://www.thepilotfolkestone.co.uk/pdfs/thepilot_menu_drinks-hot.pdf",
    "coffee", "Cortardo", 3.25),
  reading("venue-uk-n4693974643", "https://notsarestaurants.co.uk/wp-content/uploads/2026/11/Notsa-Christmas-Cocktails-2026-Web.pdf",
    "cocktail", "Jack Frost", 9.95, "Each"),
])("shows $drinkLabel with the original serving only on the reviewed menu", (row) => {
  expect(isValidUkPriceBundleRow(row)).toBe(true);
  expect(venueDisplayMenuUpdates([row])).toMatchObject([{ drinkName: row.drinkLabel, servingSize: row.servingSize }]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
  expect(isValidUkPriceBundleRow({ ...row, menuOnly: undefined })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, venueId: "venue-uk-n11658441" })).toBe(false);
});

it("keeps a measured house wine on the same Letchworth list available for comparison", () => {
  const glass = reading("venue-uk-w884349986", letchworth, "wine", "SHIRAZ, CABLE CROSSING, AUSTRALIA", 6.8, "175ml");
  expect(namedBundleMenuUpdates([{ ...glass, menuOnly: undefined }])).toMatchObject([{ priceGbp: 6.8 }]);
  expect(isValidUkPriceBundleRow({ ...glass, servingSize: "200ml" })).toBe(false);
});

it.each([
  reading("venue-uk-w1078778803", "https://theroyaloaktetbury.co.uk/drinks-menu", "beer", "Asahi 5.0%", 6.5, "unknown"),
  reading("venue-uk-n400789627", swordDesserts, "coffee", "Espresso", 2.8, "unknown"),
])("leaves both $drinkLabel sizes unspecified even when one amount is twice the other", (row) => {
  const pair = [{ ...row, priceColumn: 1 }, { ...row, priceColumn: 2, priceGbp: row.category === "beer" ? 3.25 : 3.2 }];
  expect(pair.every(isValidUkPriceBundleRow)).toBe(true);
  expect(venueDisplayMenuUpdates(pair).map((item) => item.priceColumn)).toEqual([1, 2]);
  expect(namedBundleMenuUpdates(pair)).toEqual([]);
  expect(pair.some(isRecordedPintPrice)).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, priceColumn: 3 })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, servingSize: "Pint", menuOnly: undefined })).toBe(false);
});

it.each([
  { ...reading("venue-uk-n34043297",
    "https://backlanetavern.co.uk/menu/",
    "wine", "Enfants Blanc, Famille Laudet – France", 18, "Carafe"), observedAt: "2026-12-26T05:40:24.464Z" },
  { ...reading("venue-uk-w1116079927",
    "https://www.themagherainn.com/app/themes/themagherainn/content/media/maghera-drinks-menu.pdf?v=1795005728",
    "alcohol-free", "Gordons Gin (No & Low)", 4.8, "Not stated"), observedAt: "2026-10-13" },
  { ...reading("venue-uk-w1161803015",
    "https://delucasbars.com/drinks",
    "vodka", "Grey Goose", 150, "Bottle"), observedAt: "2026-12-27" },
  { ...reading("venue-uk-w1161803015",
    "https://delucasbars.com/drinks",
    "cocktail", "Volcano Bowl", 120, "Serves 6"), observedAt: "2026-12-27" },
  { ...reading("venue-uk-w616081584",
    "https://www.angelandcrown.co.uk/wp-content/uploads/2026/07/Drink_Menu_Angel_and_Crown.pdf",
    "alcohol-free", "Florida", 8.5, "Not stated"), observedAt: "2026-07-07" },
  { ...reading("venue-uk-w136180209",
    "https://www.foxatwillian.co.uk/media/5vibf50h/the-fox-drinks-menu.pdf",
    "wine", "Rose et Or Chateau Minuty", 10, "125ml"), observedAt: "2025-08-13" },
  { ...reading("venue-uk-w136180209",
    "https://www.foxatwillian.co.uk/media/xumdujrm/fox-drinks-menu-new-wine-btg-march-21st-2025.pdf",
    "coffee", "French Liqueur Coffee", 9.5, "Not stated"), observedAt: "2025-03-22" },
  { ...reading("venue-uk-w1296824569",
    "https://www.redlionthurgarton.co.uk/assets/docs/drinks.pdf",
    "alcohol-free", "Cos’no’politan", 9, "Not stated"), observedAt: "2025-08-13" },
  { ...reading("venue-uk-w204903790",
    "https://thechequersmatchinggreen.co.uk/wp-content/uploads/2026/04/Drinks-List-April-2026.pdf",
    "coffee", "STRONG FLAT WHITE", 4.75, "Not stated"), observedAt: "2026-03-30" },
  { ...reading("venue-uk-w206549732",
    "https://www.theembassyhotelhull.co.uk/_webedit/uploaded-files/All%20Files/Gingers%20%20menu%202026%20Jan.pdf",
    "coffee", "Latte con Panna", 4.5, "Not stated"), observedAt: "2026-01-12" },
  { ...reading("venue-uk-n2039979759",
    "https://www.dogandduckemmbrook.co.uk/wp-content/uploads/2026/04/Drinks-Menu-2026-february-.pdf",
    "coffee", "Espesso", 3, "Not stated"), observedAt: "2026-04-27" },
  { ...reading("venue-uk-w98700378",
    "https://theblackbulldewsbury.co.uk/wp-content/uploads/2019/10/Black-Bull-Wine-list.pdf",
    "wine", "il Castelli Prosecco DOC", 22.95, "Not stated"), observedAt: "2019-10-16" },
  { ...reading("venue-uk-n3357929212",
    "https://www.theritzlondon.com/content/uploads/2024/12/The-Rivoli-Bar-January-Menu-2025.pdf",
    "coffee", "Ritz Filter Coffee", 9.5, "Not stated"), observedAt: "2024-12-31" },
  { ...reading("venue-uk-n1907450735",
    "https://thevineyardnewcastle.co.uk/wp-content/uploads/2022/04/Vineyard-Double-Sided-A4-Menu-11.04.22.pdf",
    "shot", "Loaded Gun", 15, "Tray of 5 shots"), observedAt: "2022-04-12" },
  { ...reading("venue-uk-n1510001460",
    "https://thebierkeller.com/wp-content/uploads/2025/06/Shooters-Drinks-Menu-A5-Spread-MAY.pdf",
    "beer", "Carling 4%", 5.95, "Pint"), observedAt: "2025-05-20" },
  { ...reading("venue-uk-n1510001460",
    "https://thebierkeller.com/wp-content/uploads/2025/06/Shooters-Drinks-Menu-A5-Spread-MAY.pdf",
    "other", "Carling Cider 4%", 5.95, "Pint"), observedAt: "2025-05-20" },
  { ...reading("venue-flflsf",
    "https://thewrestlershighgate.com/drinks/",
    "wine", "‘LIA’ PET-NAT ROSADO, NIVARIUS", 7.7, "125ml"), observedAt: "2026-12-26T05:34:46.771Z" },
  { ...reading("venue-uk-n34043297",
    "https://backlanetavern.co.uk/menu/",
    "wine", "‘Bordeaux blend’, Meerlust Rubicon – 2018 – Stellenbosch, South Africa", 92, "Bottle"), observedAt: "2026-12-26T05:40:24.464Z" },
])("shows $drinkLabel with its stated terms and only at the matching venue", (row) => {
  expect(venueDisplayMenuUpdates([row])).toMatchObject([{ drinkName: row.drinkLabel, servingSize: row.servingSize, priceGbp: row.priceGbp }]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
  expect(isRecordedPintPrice(row)).toBe(false);
  expect(listedBeerPintRow(row)).toBe(false);
  expect(venueDisplayMenuUpdates([{ ...row, venueId: "venue-uk-w884349986" }])).toEqual([]);
  expect(venueDisplayMenuUpdates([{ ...row, sourceUrl: aperitivo, publisher: "laperitivoliverpool.co.uk" }])).toEqual([]);
});

it("keeps the Old Crown’s d’A wine glasses separate from its bottles", () => {
  const url = "https://oldcrowngirton.com/menus/drinks-menu.pdf";
  const bottle = reading("venue-uk-w159256015", url, "wine", "d’A Malbec", 28.5, "Bottle");
  const glass = { ...bottle, priceGbp: 7.3, servingSize: "175ml", menuOnly: undefined };
  expect(venueDisplayMenuUpdates([bottle, glass]).map((drink) => drink.servingSize)).toEqual(["Bottle", "175ml"]);
  expect(namedBundleMenuUpdates([bottle, glass])).toMatchObject([{ priceGbp: 7.3 }]);
  expect(venueDisplayMenuUpdates([{ ...glass, venueId: "venue-uk-w884349986" }])).toEqual([]);
  expect(venueDisplayMenuUpdates([{ ...glass, servingSize: "250ml", drinkLabel: "d’A Wine" }])).toEqual([]);
});

it("cannot promote a Shooters room pint to the main bar or apply its measure to a spirit", () => {
  const shot = reading("venue-uk-n1510001460",
    "https://thebierkeller.com/wp-content/uploads/2025/06/Shooters-Drinks-Menu-A5-Spread-MAY.pdf",
    "beer", "Carling 4%", 5.95, "Pint");
  expect(isValidUkPriceBundleRow(shot)).toBe(true);
  expect(isValidUkPriceBundleRow({ ...shot, menuOnly: undefined })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...shot, category: "gin" })).toBe(false);
});

const exchange = "https://londoncocktailexchange.com/wp-content/uploads/2025/12/RCE-Menu-2025.pdf";
const brooklyn = "https://www.brooklynbar.co.uk/wp-content/uploads/2022/11/EBG_B004-BROOKLYN-COCKTAIL-MENU-1-3-A3-6pp-MAY2022.pdf";
const lindisfarne = "https://www.inncollectiongroup.com/wp-content/uploads/2026/04/LFI-The-Lindisfarne-Inn-Drinks-Spring-2026-WEB.pdf";
const paddleMenu = "https://www.meatandbarrel.net/uploads/b/90c013d0-b6f7-11ea-9246-29edf3205ab4/M&B%20SMALL%20Menu%20NOV%2020%20v3.pdf";

it.each([
  reading("venue-uk-n12248019901", exchange, "wine", "Merlot-Corvina", 7, "125ml"),
  reading("venue-uk-n12248019901", exchange, "wine", "Merlot-Corvina", 30, "Bottle"),
  reading("venue-uk-n5002591274", brooklyn, "vodka", "Absolut", 70, "70cl"),
  reading("venue-uk-n5002591274", brooklyn, "other", "Hennessy", 120, "70cl"),
  reading("venue-uk-w239371830", lindisfarne, "wine", "Harveys Bristol Cream", 4, "50ml"),
  reading("venue-uk-w239371830", lindisfarne, "other", "Lindisfarne Mead Pink", 10, "Spritz"),
  reading("venue-uk-n1982094449", paddleMenu, "beer", "Taster Paddle", 6, "3 x 1/3 pint"),
])("keeps $drinkLabel ($servingSize) on the historical menu only", (row) => {
  expect(isValidUkPriceBundleRow(row)).toBe(true);
  expect(venueDisplayMenuUpdates([row])).toMatchObject([{ drinkName: row.drinkLabel, servingSize: row.servingSize }]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
  expect(isRecordedPintPrice(row)).toBe(false);
  expect(listedBeerPintRow(row)).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, menuOnly: undefined })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, venueId: "elsewhere" })).toBe(false);
});

it("ties historical measures to the right drink and source", () => {
  const paddle = reading("venue-uk-n1982094449", paddleMenu, "beer", "Taster Paddle", 6, "3 x 1/3 pint");
  expect(isValidUkPriceBundleRow({ ...paddle, servingSize: "Pint" })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...paddle, sourceUrl: paddleMenu + "?other" })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...paddle, drinkLabel: "Amstel" })).toBe(false);
  expect(isValidUkPriceBundleRow(reading("venue-uk-n5002591274", brooklyn, "wine", "Absolut", 70, "70cl"))).toBe(false);
  expect(isValidUkPriceBundleRow(reading("venue-uk-w239371830", lindisfarne, "beer", "Mead", 10, "Spritz"))).toBe(false);
});

it.each([
  reading("venue-uk-n5002591274", brooklyn, "alcohol-free", "Nojito", 5),
  reading("venue-uk-w239371830", lindisfarne, "alcohol-free", "Rum Punch (non alc)", 8.95),
  reading("venue-uk-w239371830", lindisfarne, "coffee", "Bailey Latte", 7.95),
  reading("venue-uk-w239371830", lindisfarne, "coffee", "Irish Coffee", 7.95),
  reading("venue-uk-w239371830", lindisfarne, "coffee", "Grand French Coffee", 7.95),
  reading("venue-uk-n5735120926", "https://boraboracocktailbar.co.uk/wp-content/uploads/2023/06/Bora-Bora-Drinks-Menu.pdf",
    "alcohol-free", "Superberry", 5.5),
  reading("venue-uk-n476024936", "https://thelivelounge.com/wp-content/uploads/2022/11/Drinks-Menu-2.0.pdf",
    "alcohol-free", "Bavaria", 2.3),
])("shows $drinkLabel only under the section printed by this operator", (row) => {
  expect(venueDisplayMenuUpdates([row])).toMatchObject([{ drinkName: row.drinkLabel }]);
  expect(venueDisplayMenuUpdates([{ ...row, sourceUrl: row.sourceUrl + "?other" }])).toEqual([]);
  expect(venueDisplayMenuUpdates([{ ...row, venueId: "elsewhere" }])).toEqual([]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
});

it.each([
  ["venue-uk-n12248019901", "London Cocktail Exchange", "2025"],
  ["venue-uk-n1982094449", "three", "2020"],
  ["venue-uk-n476024936", "30%", "2022"],
  ["venue-uk-n5002591274", "Red Bull", "2022"],
  ["venue-uk-w239371830", "mead", "2026"],
  ["venue-uk-w294924903", "half pint", "2022"],
  ["venue-uk-w1413829382", "hot drinks", "2023"],
  ["venue-uk-n371063206", "Jumilla", "2021"],
  ["venue-uk-w1296824569", "seasonal", "2025"],
  ["venue-uk-n5735120926", "Superberry", "2021"],
])("discloses the relevant terms and year for %s", (venueId, terms, year) => {
  expect(venueMenuNote(venueId)).toContain(terms);
  expect(venueMenuNote(venueId)).toContain(year);
});

const swanWinter = "https://theswanatnibley.co.uk/wp-content/uploads/SWWinter2026.pdf";
const swan = "venue-uk-w100988434";
const festiveGin = "Tarquin’s “Spirit of Christmas” Gin with Fever-Tree Indian Tonic";

it.each([
  reading(swan, swanWinter, "wine", "Chapel Down Brut", 12, "125ml"),
  reading(swan, swanWinter, "wine", "Chapel Down Brut", 65, "750ml"),
  reading(swan, swanWinter, "wine", "Mulled Wine", 7.95, "250ml"),
  reading(swan, swanWinter, "gin", festiveGin, 6.95, "25ml"),
  reading(swan, swanWinter, "gin", festiveGin, 9.5, "50ml"),
])("shows the Swan’s winter $drinkLabel ($servingSize) only as a seasonal serving", (row) => {
  expect(isValidUkPriceBundleRow(row)).toBe(true);
  expect(venueDisplayMenuUpdates([row])).toMatchObject([{ drinkName: row.drinkLabel, servingSize: row.servingSize }]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
  expect(isValidUkPriceBundleRow({ ...row, menuOnly: undefined })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, venueId: "another-swan" })).toBe(false);
});

it("keeps the seasonal gin with its tonic and the optional charge at the correct Swan", () => {
  const gin = reading(swan, swanWinter, "gin", festiveGin, 6.95, "25ml");
  expect(isValidUkPriceBundleRow({ ...gin, sourceUrl: swanWinter + "?other" })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...gin, category: "vodka" })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...gin, servingSize: "125ml" })).toBe(false);
  const note = venueMenuNote(swan);
  expect(note).toContain("winter 2026");
  expect(note).toContain("gin with tonic");
  expect(note).toContain("10% charge for table service is optional");
});

it("preserves the printed coffee name only on the Wheatsheaf’s Atherstone menu", () => {
  const coffee = reading("venue-uk-n771112360",
    "https://www.thesheaf.co.uk/wp-content/uploads/2023/06/Price-List-June-2023.pdf", "coffee", "Cappuchino", 2);
  expect(venueDisplayMenuUpdates([coffee])).toMatchObject([{ drinkName: "Cappuchino" }]);
  expect(venueDisplayMenuUpdates([{ ...coffee, venueId: swan }])).toEqual([]);
  expect(venueDisplayMenuUpdates([{ ...coffee, sourceUrl: swanWinter }])).toEqual([]);
  expect(namedBundleMenuUpdates([coffee])).toEqual([]);
});

it("leaves the sizes of Noel’s second beer prices open and never ranks them as pints", () => {
  const menu = "https://noelsbar.co.uk/wp-content/uploads/2026/07/Noels-Cocktail-2026-web_compressed.pdf";
  const beer = reading("venue-bhm-1cnswoa", menu, "beer", "Pravha", 6.5);
  expect(venueMenuNote(beer.venueId)).toContain("£6.50");
  expect(isValidUkPriceBundleRow(beer)).toBe(true);
  expect(isRecordedPintPrice(beer)).toBe(false);
  expect(namedBundleMenuUpdates([beer])).toEqual([]);
  expect(isValidUkPriceBundleRow({ ...beer, servingSize: "Pint" })).toBe(false);
});

it("describes No 14’s sample wines without inferring a current promotion", () => {
  expect(venueMenuNote("venue-lds-pvpq9q")).toContain("does not name a month");
});

const basingstokeMenu = "https://www.duckandtipple.co.uk/drink";
const oldHunstantonWines = "https://www.theancientmarinerinn.co.uk/wp-content/uploads/sites/3/2026/12/The-Ancient-Mariner-Wine-List.pdf";

it.each([
  reading("venue-uk-w61523348", "https://blacksmithsloughborough.co.uk/wp-content/uploads/2024/06/LCP-The-Blacksmiths-Drinks-Menu-A4-1.pdf",
    "wine", "WADDLING DUCK SAUVIGNON BLANC", 6.45, "175ml"),
  reading("venue-bri-bgtmn1", "https://thestaranddove.com/file/2022/06/Sample-Wine-Menu-June-2022.pdf",
    "wine", "2018, Pecorino, Abruzzo, Amodo", 6, "175ml"),
  reading("venue-mcr-9o4nh4", "https://www.carltonclubprestwich.co.uk/bar-tariff.php",
    "wine", "Wine", 5, "187ml"),
  reading("venue-uk-n4317791414", "https://www.thecliffbarandkitchen.co.uk/images/winelist.jpg",
    "wine", "Red wine", 3.3, "185ml bottle"),
  reading("venue-uk-w305528110", oldHunstantonWines,
    "wine", "Brume di Monte Pinot Grigio, Pavia, Lombardy, Italy", 19, "500ml Carafe"),
  reading("venue-uk-w305528110", oldHunstantonWines,
    "wine", "\"Julia Florista\" Tinto, Vidigal, Lisboa, Portugal", 29, "Bottle"),
  reading("venue-uk-w305528110", oldHunstantonWines,
    "wine", "\"Julia Florista\" Tinto, Vidigal, Lisboa, Portugal", 6.85, "175ml"),
  reading("venue-uk-w305528110", oldHunstantonWines,
    "wine", "\"Julia Florista\" Tinto, Vidigal, Lisboa, Portugal", 19.85, "500ml Carafe"),
])("keeps the printed $servingSize price for $drinkLabel with its operator", (row) => {
  expect(isValidUkPriceBundleRow(row)).toBe(true);
  expect(venueDisplayMenuUpdates([row])).toMatchObject([{ drinkName: row.drinkLabel, servingSize: row.servingSize }]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
  expect(isValidUkPriceBundleRow({ ...row, menuOnly: undefined })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, venueId: "another-pub" })).toBe(false);
});

it.each([
  reading("venue-uk-w915475128", "https://www.thebellkennett.co.uk/_files/ugd/3cbf82_17912893f21340f7acee522fa9e47f47.pdf",
    "coffee", "Cappucchino", 4, "Not stated"),
  reading("venue-uk-n1392836247", "https://www.thefivebellseastry.com/_files/ugd/4c9ec6_2f38ac99d0534f38b1f02b2c4d7cdb45.pdf",
    "coffee", "Rombouts Coffee", 3.5, "Not stated"),
  reading("venue-uk-w110258865", "https://www.angel-inn.co.uk/_files/ugd/6deb9e_ec6b222e356f43979637027bb14b1045.pdf",
    "coffee", "Cappucuino", 3.35, "Not stated"),
  reading("venue-uk-n314849260", "https://theswanseajack.com/menus/",
    "alcohol-free", "Hawaiian Rum Punch Mocktail", 6, "Not stated"),
  reading("venue-uk-n14170132810", "https://www.daisygreenfood.com/bondi/menu/",
    "coffee", "Miso Caramel Mont Blanc", 6.6, "Not stated"),
  reading("venue-uk-n14170132810", "https://www.daisygreenfood.com/bondi/menu/",
    "coffee", "Iced Apple Crumble Latte", 5.5, "Not stated"),
  reading("venue-uk-n14170132810", "https://www.daisygreenfood.com/bondi/menu/",
    "coffee", "Apple Crumble Latte", 5.3, "Not stated"),
])("recognises $drinkLabel in this menu section only", (row) => {
  expect(venueDisplayMenuUpdates([row])).toMatchObject([{ drinkName: row.drinkLabel }]);
  expect(venueDisplayMenuUpdates([{ ...row, venueId: "another-pub" }])).toEqual([]);
  expect(venueDisplayMenuUpdates([{ ...row, sourceUrl: row.sourceUrl + "?other" }])).toEqual([]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
});

it.each([
  reading("venue-uk-n12161126168", basingstokeMenu,
    "beer", "Tipple Tap", 4.6, "Pint"),
  reading("venue-uk-n12161126168", basingstokeMenu,
    "other", "Orchard Thieves", 4.6, "Pint"),
  reading("venue-uk-n12161126168", basingstokeMenu,
    "soft-drink", "Lime and soda", 1.5, "Pint"),
  reading("venue-uk-n12161126168", basingstokeMenu,
    "soft-drink", "Coke", 2.3, "Regular"),
])("shows $drinkLabel without counting it as a comparable beer pint", (row) => {
  expect(isValidUkPriceBundleRow(row)).toBe(true);
  expect(venueDisplayMenuUpdates([row])).toMatchObject([{ drinkName: row.drinkLabel }]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
  expect(isRecordedPintPrice(row)).toBe(false);
  expect(listedBeerPintRow(row)).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, menuOnly: undefined })).toBe(false);
});

it("retains the two identified Siren pints from the same Basingstoke list", () => {
  for (const [label, price] of [["Siren Pastel Pils", 5.1], ["Siren Lumina", 5]] as const) {
    const listing = reading("venue-uk-n12161126168", basingstokeMenu, "beer", label, price, "Pint");
    expect(isRecordedPintPrice(listing)).toBe(false);
    expect(listedBeerPintRow(listing)).toBe(false);
    const pint = { ...listing, menuOnly: undefined };
    expect(isValidUkPriceBundleRow(pint)).toBe(true);
    expect(isRecordedPintPrice(pint)).toBe(true);
    expect(listedBeerPintRow(pint)).toBe(true);
  }
});

it.each([
  ["venue-uk-w1060881739", "per person"],
  ["venue-uk-w61523348", "proof"],
  ["venue-bri-bgtmn1", "dessert"],
  ["venue-mcr-9o4nh4", "membership"],
  ["venue-uk-n4317791414", "185ml"],
  ["venue-bri-133fo9t", "preorders"],
  ["venue-uk-w915475128", "10%"],
  ["venue-uk-w678022502", "breakfast"],
  ["venue-uk-n14170132810", "£1"],
  ["venue-uk-n2689449566", "Christmas"],
  ["venue-uk-w298212218", "festive"],
  ["venue-uk-n3357929212", "£23"],
  ["venue-uk-n14486188067", "13.5%"],
  ["venue-uk-n12161126168", "Tipple Tap"],
  ["venue-uk-w305528110", "500ml"],
])("keeps the conditions for %s on the venue menu", (id, text) => {
  expect(venueMenuNote(id)?.toLowerCase()).toContain(text.toLowerCase());
});

const roomBar = "https://www.centralkaraoke.uk/food-drink";
const copperBar = "https://coppercats.uk/copper-cats-bar-menu.pdf";
const mulwraySample = "https://www.theblueposts.co.uk/wp-content/uploads/2026/09/from-Wed-TM-WINE-LIST-05.26pdf.pdf";
const mumuBooths = "https://www.mumuexperience.com/mumu/wp-content/uploads/2020/01/Mu-Mus-Booth-Menu-PDF.pdf";
const scholarMenu = "https://www.ishvenues.uk/wp-content/uploads/2025/07/TTS-Menu-2025.pdf";
const revengeBar = "https://revenge.co.uk/r-bar-drinks-menu/";
const maltTea = "https://www.themaltlounge.co.uk/wp-content/uploads/2021/05/The-Malt-Drinks-Tea-Coffee-2021.pdf";
const maltSpirits = "https://www.themaltlounge.co.uk/wp-content/uploads/2023/08/The-Malt-Spirits-Menu.pdf";
const bartsSpring = "https://www.barts-london.com/propeller/uploads/sites/8/2024/10/25_03-Barts-drinks-menu-DIG.pdf";

it.each([
  reading("venue-uk-w186310152", roomBar, "coffee", "HK style coffee", 4.5),
  reading("venue-uk-w186310152", roomBar, "wine", "House wine bottle", 18.5, "700ml"),
  reading("venue-uk-w186310152", roomBar, "soft-drink", "Soda (mixer jug)", 5.5, "1L"),
  reading("venue-uk-w186310152", roomBar, "whisky", "The Famous Grouse", 130, "700ml"),
  reading("venue-uk-n4437784594", copperBar, "wine", "Prosecco, Famiglia Botter", 7, "20cl bottle"),
  reading("venue-uk-n4437784594", copperBar, "wine", "Tinamou Cabernet Sauvignon Chile", 6.75, "175ml"),
  reading("venue-uk-n4437784594", "https://coppercats.uk/", "beer", "Copper Cats Lager", 5.9, "Pint"),
  reading("venue-uk-n4437784594", "https://coppercats.uk/", "other", "Kopparberg Crisp Apple", 3.1, "Half pint"),
  reading("venue-uk-n9502835617", mulwraySample,
    "wine", "2007 Sauternes Cuvée Thumos, Semillon/Sauvignon, Rousset-Peyraguey, Bordeaux", 100, "375ml"),
  reading("venue-uk-n1366611040", mumuBooths, "wine", "Magnum of Prosecco", 49.5, "1750ml"),
  reading("venue-uk-n1366611040", mumuBooths, "wine", "Bottega Gold Rose", 7.5, "200ml"),
  reading("venue-uk-n2766493528", scholarMenu, "coffee", "Latte (regular)", 3.5),
  reading("venue-uk-n2766493528", scholarMenu, "coffee", "Double Espresso Mocchiato (regular)", 3.5),
  reading("venue-uk-w137389399", revengeBar, "rum", "Duppy House Spiced Rum", 5.5, "25ml"),
  reading("venue-uk-w137389399", revengeBar, "rum", "Duppy House Spiced Rum", 7.5, "50ml"),
  reading("venue-uk-w137389399", revengeBar, "cocktail", "Pimms No.1 & lemonade", 6.7, "50ml"),
  reading("venue-uk-w137389399", revengeBar, "soft-drink", "Tonic", 3.7, "Pint"),
  reading("venue-uk-w137389399", revengeBar, "beer", "Fosters", 5.6),
  reading("venue-uk-n12239831101", maltTea, "coffee", "Espresso (coffee)", 3),
  reading("venue-uk-n12239831101", maltSpirits, "vodka", "Haku Vodka", 13, "50ml"),
  reading("venue-uk-n12239831101", maltSpirits, "whisky", "Karuizawa 1984 Sherry Cask #3663", 32500, "Bottle"),
  reading("venue-uk-n9594135917", bartsSpring, "alcohol-free", "Lucky Saint Lager 0.5%", 6.8, "33cl"),
  reading("venue-uk-n9594135917", bartsSpring, "beer", "Camden Pale Ale 4%", 7.2, "33cl"),
])("shows $drinkLabel at $priceGbp only on the correct venue menu", (row) => {
  expect(isValidUkPriceBundleRow(row)).toBe(true);
  expect(venueDisplayMenuUpdates([row])).toMatchObject([{ drinkName: row.drinkLabel, servingSize: row.servingSize }]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
  expect(listedBeerPintRow(row)).toBe(false);
  expect(isRecordedPintPrice(row)).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, menuOnly: undefined })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, venueId: "another-bar" })).toBe(false);
});

it("does not transfer measured cocktail prices to unmeasured R-Bar beers", () => {
  expect(isValidUkPriceBundleRow(reading("venue-uk-w137389399", revengeBar, "beer", "Fosters", 5.6, "Pint"))).toBe(false);
  expect(isValidUkPriceBundleRow(reading("venue-uk-w137389399", revengeBar, "cocktail", "Pimms No.1 & lemonade", 6.7, "25ml"))).toBe(false);
});

it.each([
  ["venue-uk-w186310152", "karaoke"],
  ["venue-uk-n4437784594", "walk-in"],
  ["venue-uk-n9502835617", "sample"],
  ["venue-uk-n1366611040", "booth"],
  ["venue-uk-n2766493528", "membership"],
  ["venue-uk-w137389399", "8pm"],
  ["venue-uk-n2916237763", "13.5%"],
  ["venue-uk-n12239831101", "2023"],
  ["venue-uk-n9594135917", "March 2025"],
])("states the menu restrictions at %s", (id, term) => {
  expect(venueMenuNote(id)?.toLowerCase()).toContain(term.toLowerCase());
});

const hounslowDrinks = "https://table11.co.uk/table11-shisha-lounge-menu/";
const radioCocktails = "https://radiorooftop.com/radiomenus/";

it.each([
  reading("venue-55zk1k", hounslowDrinks, "coffee", "Espresso", 3),
  reading("venue-55zk1k", hounslowDrinks, "soft-drink", "Teapot Small (For 2)", 5.5),
  reading("venue-55zk1k", hounslowDrinks, "soft-drink", "Teapot Large (For 4)", 9.5),
  reading("venue-55zk1k", hounslowDrinks, "alcohol-free", "Pina Colada (mocktail)", 5.5),
  reading("venue-uk-n2916237763", radioCocktails, "cocktail", "Ume Boulevardier", 19),
])("preserves the operator's total for $drinkLabel without assuming a standard serving", (row) => {
  expect(isValidUkPriceBundleRow(row)).toBe(true);
  expect(venueDisplayMenuUpdates([row])).toMatchObject([{ drinkName: row.drinkLabel, servingSize: "Not stated" }]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
  expect(isValidUkPriceBundleRow({ ...row, menuOnly: undefined })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, venueId: "venue-uk-n6386762785" })).toBe(false);
});

it("keeps the £10 minimum per guest at Table 11 only", () => {
  expect(venueMenuNote("venue-55zk1k")).toContain("£10 per person");
  expect(venueMenuNote("venue-55zk1k")).toContain("whole pot");
  expect(venueMenuNote("venue-uk-n2916237763")).toContain("13.5%");
  expect(venueMenuNote("venue-uk-n6386762785")).toBeNull();
});

const sideHustleDinner = "https://assets.hiltonstatic.com/images/v1718959221/dx/wp/lonnmnd-nomad-london/media-library/Side-Hustle-Dining-Menu/Side-Hustle-Dining-Menu.pdf";
const rothwellDrinks = "https://theredlionrothwell.co.uk/menus?menu=drinks";
const cortonBreakfast = "https://thequeensarms.com/dine/menus";

it.each([
  reading("venue-uk-w244088488", "https://www.tiltedwigwarwick.co.uk/_files/ugd/6d9fab_f3788e3679ba4ec4894fdc09bd2be505.pdf",
    "soft-drink", "Pot of Tea", 3, "Pot"),
  reading("bar-side-hustle", sideHustleDinner, "cocktail", "Seasonal Margarita (Mango, Guava & Almond)", 18),
  reading("venue-uk-n4528462826", "https://petitcafe.uk/wp-content/uploads/2026/11/PetitCafeDrinksAW2026-27.pdf",
    "coffee", "Pistachio Latte", 5),
  reading("venue-uk-n257167103", "https://www.foxandgoat.co.uk/wp-content/uploads/2025/05/Copy-of-Menu-may-25.pdf",
    "soft-drink", "Lemon & Ginger Tea (Pot)", 3),
  reading("venue-uk-w186310152", roomBar, "cocktail", "Twilight (passion fruit)", 36, "1L"),
  reading("venue-uk-n7728004959", cortonBreakfast, "coffee", "Mozzo flat white", 3.5),
  reading("venue-uk-n7728004959", cortonBreakfast, "coffee", "Mozzo cappuccino", 3.5),
  reading("venue-uk-n7728004959", cortonBreakfast, "coffee", "Mozzo americano", 3.5),
  reading("venue-uk-n678290897", rothwellDrinks, "alcohol-free", "Nojito", 6.5),
])("keeps $drinkLabel on its own dated menu and out of rankings", (row) => {
  expect(isValidUkPriceBundleRow(row)).toBe(true);
  expect(venueDisplayMenuUpdates([row])).toMatchObject([{ drinkName: row.drinkLabel, servingSize: row.servingSize }]);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
  expect(isValidUkPriceBundleRow({ ...row, menuOnly: undefined })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, venueId: "another-pub" })).toBe(false);
});

it("does not restrict the entire Rothwell and Side Hustle drinks lists", () => {
  for (const row of [
    reading("bar-side-hustle", sideHustleDinner, "beer", "Mexican Lager (Pacifico)", 6, "330ml"),
    reading("venue-uk-n678290897", rothwellDrinks, "beer", "Corona", 4, "Bottle"),
  ]) expect(isValidUkPriceBundleRow({ ...row, menuOnly: undefined })).toBe(true);
  expect(venueDisplayMenuUpdates([reading("venue-uk-n678290897", roomBar, "alcohol-free", "Nojito", 6.5)])).toEqual([]);
  expect(venueDisplayMenuUpdates([reading("venue-uk-n7728004959", rothwellDrinks, "coffee", "Mozzo flat white", 3.5)])).toEqual([]);
});

it.each([
  ["venue-uk-w244088488", "April 2024"],
  ["bar-side-hustle", "15%"],
  ["venue-uk-n4528462826", "Berry Street"],
  ["venue-uk-n257167103", "9am to 11am"],
  ["venue-uk-w186310152", "1L"],
  ["venue-uk-n7728004959", "breakfast"],
])("states when or where the limited menu applies at %s", (id, term) => {
  expect(venueMenuNote(id)).toContain(term);
});

it("shows the Shoeburyness fizz without guessing a pour from another wine", () => {
  const source = "https://angelinnpub.co.uk/wp-content/uploads/2026/09/Wine-List-September-2026.pdf";
  const fizz = reading("venue-uk-w1534692609", source, "wine", "de Bernard Prosecco Extra Dry DOC (Italy)", 34);
  expect(venueDisplayMenuUpdates([fizz])).toMatchObject([{ drinkName: fizz.drinkLabel, servingSize: "Not stated" }]);
  expect(namedBundleMenuUpdates([fizz])).toEqual([]);
  expect(venueDisplayMenuUpdates([{ ...fizz, venueId: "venue-uk-n4547173993" }])).toEqual([]);
  expect(isValidUkPriceBundleRow({ ...fizz, menuOnly: undefined })).toBe(false);
  const glass = reading(fizz.venueId, source, "wine", "Dudley Stone Chenin Blanc (South Africa 2024)", 5.6, "175ml");
  expect(isValidUkPriceBundleRow({ ...glass, menuOnly: undefined })).toBe(true);
  expect(venueMenuNote(fizz.venueId)).toContain("Parsons Corner");
});

it("keeps seasonal drinks with the December Angel Inn menu", () => {
  const wine = reading("venue-uk-w1534692609", "https://angelinnpub.co.uk/wp-content/uploads/2026/12/Venue-Menu-Single-Page-Dec-2026-WEB.pdf",
    "wine", "Mulled Wine", 8);
  expect(isValidUkPriceBundleRow(wine)).toBe(true);
  expect(isValidUkPriceBundleRow({ ...wine, venueId: "venue-uk-n4547173993" })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...wine, menuOnly: undefined })).toBe(false);
  expect(namedBundleMenuUpdates([wine])).toEqual([]);
});

it.each([
  ["other", "Take Pineapple Tequila", 6.9, 8.9],
  ["alcohol-free", "Three Spirit Livener", 5.8, 7.8],
] as const)("keeps both prices for %s in print order without assigning volumes", (category, label, first, second) => {
  const source = reading("venue-uk-w137389399", revengeBar, category, label, first, "unknown");
  const rows = [first, second].map((priceGbp, i) => ({ ...source, priceGbp, priceColumn: i + 1 }));
  for (const row of rows) {
    expect(isValidUkPriceBundleRow(row)).toBe(true);
    expect(isValidUkPriceBundleRow({ ...row, drinkLabel: "Something else" })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...row, venueId: "venue-uk-w137389409" })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...row, priceColumn: 3 })).toBe(false);
    expect(isValidUkPriceBundleRow({ ...row, servingSize: "50ml" })).toBe(false);
  }
  const displays = venueDisplayMenuUpdates(rows).map((u) => [u.servingSize, u.priceGbp]);
  expect(displays).toEqual([["Price 1 · size not stated", first], ["Price 2 · size not stated", second]]);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
});

it("allows only the printed Baileys shot size and explains incomplete measures", () => {
  const drink = reading("venue-uk-w137389399", revengeBar, "shot", "Baileys", 5, "50ml");
  expect(isValidUkPriceBundleRow(drink)).toBe(true);
  expect(isValidUkPriceBundleRow({ ...drink, servingSize: "25ml" })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...drink, drinkLabel: "Other shot" })).toBe(false);
  expect(namedBundleMenuUpdates([drink])).toEqual([]);
  expect(venueMenuNote(drink.venueId)).toContain("Livener");
  expect(venueMenuNote("venue-uk-n12239831101")).toContain("100ml");
});

it("preserves the two unmeasured Pier 36 coffee prices in menu order", () => {
  const id = "venue-uk-n1002846996";
  const row = reading(id, "https://www.pier36.co.uk/eat-1-1", "coffee", "Latte", 3.9, "unknown");
  const pair = [{ ...row, priceColumn: 1 }, { ...row, priceColumn: 2, priceGbp: 4.4 }];
  expect(venueDisplayMenuUpdates(pair).map((v) => v.priceGbp)).toEqual([3.9, 4.4]);
  expect(namedBundleMenuUpdates(pair)).toEqual([]);
  expect(isValidUkPriceBundleRow({ ...row, priceColumn: 3 })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, priceColumn: 1, category: "beer" })).toBe(false);
  expect(venueMenuNote(id)).toContain("coffee sizes");
});

it("keeps the Manston tea and coffee amounts on the January sample only", () => {
  const row = reading("venue-uk-n509085593",
    "https://ploughmanston.com/wp-content/uploads/2026/01/plough-manston-menu-07-01-2026.pdf", "coffee", "Coffee", 3.5);
  expect(venueMenuNote(row.venueId)).toContain("Manston");
  expect(isValidUkPriceBundleRow(row)).toBe(true);
  expect(isValidUkPriceBundleRow({ ...row, menuOnly: undefined })).toBe(false);
  expect(isValidUkPriceBundleRow({ ...row, venueId: "another-plough" })).toBe(false);
  expect(namedBundleMenuUpdates([row])).toEqual([]);
});

it("shows Bellini’s lowercase mixer, shot and wine names only on the reviewed Newry menu", () => {
  const id = "venue-uk-n960932609";
  const url = "https://bellinis-newry.tablepath.com/menus";
  const rows = [
    reading(id, url, "soft-drink", "slim tonic", 2.3),
    reading(id, url, "soft-drink", "elderflower tonic", 2.8),
    reading(id, url, "shot", "kola cube", 4.6),
    reading(id, url, "shot", "toffee vodka", 4.4),
    reading(id, url, "wine", "prosecco", 8, "1/4"),
  ].map((row) => ({ ...row, observedAt: "2026-12-29T21:13:40.270Z" }));
  expect(venueDisplayMenuUpdates(rows)).toHaveLength(5);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(venueDisplayMenuUpdates(rows.map((row) => ({ ...row, venueId: "another-bar" })))).toEqual([]);
  expect(venueDisplayMenuUpdates(rows.map((row) => ({ ...row, observedAt: "2026-12-01" })))).toEqual([]);
});

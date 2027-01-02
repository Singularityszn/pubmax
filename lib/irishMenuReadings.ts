// The archived price lists use wine names that resemble days, times or offers.
// Keep these exceptions local to the published edition and exact product.
const macCurtain = new Map<string, number>([
  ["2021 Savigny-Lès-Beaune 1er VV ‘Les Rouvrettes,’ G Gillet *Drink-in Only", 155],
  ["NV A. Lamblot, Mouvance 21, Brut Nature 33C, 33PN, 33PM – 50% Reserve", 115],
  ["NV JM Sélèque, Solessence 50 PM, 40 C, 10PN MV21", 89],
  ["NV Paul Gosset, Le Montre 5 O’Clock 75PN, 20C, 5M, MV20-60% Res 16-19", 104],
  ["NV Romain Henin, La Bulle Libre, L’Odysée, Brut Nature 50PM, 40PN, 10C", 130],
  ["NV Ulysse Collin, ‘Le Jardin d’Ulysse’, 100C- Base ’17, 72 mos *Drink-in only", 355],
  ["NV Ulysse Collin, ‘Les Enfers’, BdB 100C- Base ’17, 60 mos *Drink-in only", 345],
  ["NV Ulysse Collin, ‘Les Maillons’, BdN 100PN- Base ’19, 48 mos *Drink-in only", 205],
  ["NV Ulysse Collin, ‘Les Pierrieres’, BdB 100C-Base ’19, 48 mos *Drink-in only", 235],
  ["NV Ulysse Collin, ‘Les Roises’, BdB 100C- Base ’17, 60 mos *Drink-in only", 345],
]);

const emptyGlass = new Map<string, number>([
  ["Chablis", 40],
  ["D’OMAINE DU CHATEAU - Sauvignon blanc", 28.95],
  ["D’omaine du chateau - Cabernet Sauvignon ORGANIC", 25],
  ["D’omaine du chateau, - Chardonnay Organic", 27.95],
  ["Finca Amalia Rioja", 27.95],
  ["Hunters", 25],
  ["Lamberbi", 60],
  ["Lamberti Santepietre", 23.5],
  ["Paraiso Merlot Valle Central", 19.95],
  ["Sycamore Lane White Zinfadel", 27],
]);

type Item = Record<string, unknown>;
export const greenBarMenu = "https://www.thegreen1918.ie/_files/ugd/365b05_64797772f9d64649893a0dfd6ee700a6.pdf";

// These two tap lists use “Stem” without a volume. Preserve the printed serving.
// The 33cl pours and non-beer pints also stay on their menus, outside pint comparisons.
type TapReading = readonly [label: string, category: string, size: string, eur: number];
const galwayBay = new Map<string, { slug: string; items: readonly TapReading[] }>([
  ["venue-ie-n10267923714", { slug: "oslo", items: [
    ["Foam & Fury", "beer", "Stem", 6], ["Forbidden Cats", "beer", "Stem", 6],
    ["Old Crows", "beer", "Stem", 6], ["Slurp", "beer", "Stem", 6.1],
    ["Orange Velvet", "beer", "Stem", 6.5], ["Jackrabbit (Alcoholic Ginger Beer)", "other", "Pint", 6.9],
  ] }],
  ["venue-ie-w270805425", { slug: "brewdock", items: [["Delirium Tremens", "beer", "Stem", 6.5]] }],
  ["venue-ie-n922793345", { slug: "thedewdrop", items: [["Zingibeer (Alcoholic Ginger Beer)", "other", "Pint", 6.5]] }],
  ["venue-ie-n9925226608", { slug: "salthouse", items: [
    ["Of Foam And Fury", "beer", "33cl", 5.8], ["Cave 'n' Castle", "beer", "33cl", 5.1], ["Suria", "beer", "33cl", 4.4],
  ] }],
  ["venue-ie-w683240615", { slug: "blacksheep", items: [
    ["Kriek", "beer", "33cl", 6.2], ["Best Kind of Correct", "beer", "33cl", 6],
    ["ZINGIBEER - GLUTEN FREE (Hard Ginger Beer)", "other", "Pint", 7.5],
    ["Fullsail ZERO (0.50% IPA)", "alcohol-free", "Pint", 6],
  ] }],
]);

export function reviewedIrishTapMeasure(row: Item): boolean {
  if (row.observedAt !== "2026-12-31" || row.publisher !== "galwaybaybrewery.com" ||
      row.menuOnly !== true || row.priceColumn !== undefined || row.assumedPint !== undefined ||
      row.lane !== "site-harvest" || row.standing !== "listed" || typeof row.venueId !== "string") return false;
  const venue = galwayBay.get(row.venueId);
  return !!venue && row.sourceUrl === `https://galwaybaybrewery.com/${venue.slug}/` &&
    venue.items.some(([name, category, serving, eur]) => row.drinkLabel === name &&
      row.category === category && row.servingSize === serving && row.priceGbp === eur);
}

export function reviewedIrishWineMeasure(row: Item): boolean {
  if (row.category !== "wine" || row.menuOnly !== true ||
      row.priceColumn !== undefined || typeof row.drinkLabel !== "string" || typeof row.priceGbp !== "number" ||
      row.lane !== "site-harvest" || row.standing !== "listed") return false;
  if (row.venueId === "venue-ie-w826248291") {
    return row.observedAt === "2026-12-31" && row.publisher === "thegreen1918.ie" && row.sourceUrl === greenBarMenu &&
      row.drinkLabel === "Maschio dei Cavalieri Prosecco Frizzante" && row.servingSize === "Snipe" && row.priceGbp === 8;
  }
  if (row.venueId === "venue-ie-n8986676856") {
    return row.observedAt === "2026-12-31" && row.publisher === "beachhousepub.ie" &&
      row.sourceUrl === "https://www.beachhousepub.ie/uploads/1/9/5/9/19595363/published/beach-drinksmenu-dec26-web.jpg?1796814119" &&
      row.drinkLabel === "Porta Leone Frizzante" && row.servingSize === "Snipe" && row.priceGbp === 10;
  }
  if (row.venueId === "venue-ie-w466122827") {
    return row.observedAt === "2026-12-31" && row.publisher === "thethatchedcottage.ie" &&
      row.sourceUrl === "https://thethatchedcottage.ie/wp-content/uploads/2026/09/Thatch-Menu-Final-17.5.26-V1.1.pdf" &&
      (row.drinkLabel === "Teresa Rizzi Prosecco" || row.drinkLabel === "Teresa Rizzi Rose Prosecco") &&
      row.servingSize === "Snipe" && row.priceGbp === 11;
  }
  if (row.observedAt !== "2026-12-29") return false;
  if (row.venueId === "venue-ie-n697570678" && row.publisher === "hangedmans.ie") {
    return row.sourceUrl === "https://hangedmans.ie/" && row.drinkLabel === "PROSECCO SPUMANTE" &&
      row.servingSize === "Snipe" && row.priceGbp === 9.5;
  }
  return row.venueId === "venue-ie-n5008337294" && row.publisher === "theemptyglasslimerick.com" &&
    row.sourceUrl === "https://theemptyglasslimerick.com/menu/" && row.servingSize === "pb" &&
    emptyGlass.get(row.drinkLabel) === row.priceGbp;
}

function exactEdition(row: Item): boolean {
  return row.country === "IE" && row.currency === "EUR" && row.observedAt === "2026-12-29" &&
    row.sourceType === "official_menu" && row.originalServing === undefined && row.sourceSection === undefined &&
    row.sourceOutlet === undefined && row.package === undefined && row.sizeBasis === undefined &&
    row.priceColumn === undefined && row.assumedPint === undefined;
}

/** Keep the menu's own units when the exact source confirms a nonstandard serving. */
export function isReviewedIrishServing(row: Item): boolean {
  if (row.servingSize === "Stem" && row.originalServing === "Stem") {
    return row.country === "IE" && row.currency === "EUR" && row.sourceType === "official_menu" &&
      row.package === undefined && row.sourceSection === undefined && row.sourceOutlet === undefined &&
      row.sizeBasis === undefined && reviewedIrishTapMeasure({
        ...row, publisher: row.host, lane: "site-harvest", standing: "listed", priceGbp: row.priceEur,
      });
  }
  if (!exactEdition(row) || row.menuOnly !== true || row.category !== "wine") return false;
  if (row.servingSize === "pb") {
    return reviewedIrishWineMeasure({
      ...row, publisher: row.host, lane: "site-harvest", standing: "listed", priceGbp: row.priceEur,
    });
  }
  // The separate Magnum heading covers just these two wines. Ageing in magnum is not a serving.
  return row.servingSize === "Magnum" && row.venueId === "venue-ie-n12339780852" &&
    row.host === "maccurtainwine.ie" && row.sourceUrl === "https://maccurtainwine.ie/menu/" &&
    ((row.drinkLabel === "2018 Benoit Marguet, ‘Shaman’, Grand Cru, Brut Nature 84PN, 16C" && row.priceEur === 210) ||
     (row.drinkLabel === "NV Etienne Calsac, ‘Les Rocheforts’, BdB 100C – 25% Res" && row.priceEur === 240));
}

function greenBarPageFour(row: Item): boolean {
  return row.venueId === "venue-ie-w826248291" && row.host === "thegreen1918.ie" && row.sourceUrl === greenBarMenu &&
    row.observedAt === "2026-12-31" && row.country === "IE" && row.currency === "EUR" &&
    row.sourceType === "pdf_menu" && row.sourcePage === 4 && row.menuOnly === true &&
    row.servingSize === undefined && row.originalServing === undefined && row.sourceOutlet === undefined &&
    row.package === undefined && row.priceColumn === undefined && row.assumedPint === undefined && row.sizeBasis === undefined;
}

const winterWarmers = [
  ["Baileys Latte", "coffee", 8], ["Hot Port", "wine", 7], ["Irish Coffee", "coffee", 8],
  ["Hot Whiskey", "whisky", 7], ["Hot Toddy", "cocktail", 7], ["Hot Brandy", "other", 8],
] as const;

export const cobblersBarMenu = "https://www.wyatthotel.com/cmsFiles/2026_drinks_menu.pdf";
export const cobblersCoffees: readonly string[] = ["Irish Coffee", "Baileys Coffee", "French Coffee", "Calypso Coffee"];

const cobblersHotSpecials = new Set([...cobblersCoffees, "Hot Whiskey", "Hot Port"].map(name => name.toLowerCase()));

export function isCobblersHotSpecial(row: Item): boolean {
  return row.sourceUrl === cobblersBarMenu && typeof row.drinkLabel === "string" &&
    cobblersHotSpecials.has(row.drinkLabel.trim().replace(/\s+/g, " ").toLowerCase());
}

export function isReviewedWinterWarmer(row: Item): boolean {
  if (row.sourceSection === "Liqueur coffees / Hot ones") {
    if (row.venueId !== "venue-ie-n5720905122" || row.host !== "wyatthotel.com" || row.sourceUrl !== cobblersBarMenu ||
        row.observedAt !== "2026-12-31" || row.country !== "IE" || row.currency !== "EUR" ||
        row.sourceType !== "pdf_menu" || row.sourcePage !== 14 || row.menuOnly !== true ||
        row.servingSize !== undefined || row.originalServing !== undefined || row.sourceOutlet !== undefined ||
        row.package !== undefined || row.priceColumn !== undefined || row.assumedPint !== undefined || row.sizeBasis !== undefined) return false;
    if (row.category === "coffee" && row.priceEur === 9 && typeof row.drinkLabel === "string") {
      return cobblersCoffees.includes(row.drinkLabel);
    }
    return row.priceEur === 6.5 && ((row.category === "whisky" && row.drinkLabel === "Hot Whiskey") ||
      (row.category === "wine" && row.drinkLabel === "Hot Port"));
  }
  return row.sourceSection === "Winter Warmers" && greenBarPageFour(row) &&
    winterWarmers.some(([label, category, price]) =>
      row.drinkLabel === label && row.category === category && row.priceEur === price);
}

export function isPrintedCellarTitle(row: Item): boolean {
  // The numbers form part of this cocktail's name, not a serving window.
  if (row.drinkLabel === "Too Much 10-10-20") {
    return greenBarPageFour(row) && row.sourceSection === "Cocktails" && row.category === "cocktail" && row.priceEur === 10;
  }
  if (!exactEdition(row)) return false;
  const { venueId, host, sourceUrl, category, drinkLabel, servingSize, priceEur, menuOnly } = row;
  if (venueId === "venue-ie-n775278278" && host === "graingersthemanorinn.ie") {
    return sourceUrl === "https://graingersthemanorinn.ie/drinks-menus/" && category === "shot" &&
      servingSize === "Shot" && drinkLabel === "After Eight" && priceEur === 6 && menuOnly === undefined;
  }
  if (category !== "wine" || typeof drinkLabel !== "string" || typeof priceEur !== "number") return false;
  if (venueId === "venue-ie-n7017217477" && host === "thebigromance.ie") {
    return sourceUrl === "https://www.thebigromance.ie/menu" && priceEur === 46.9 && servingSize === "Bottle" &&
      menuOnly === undefined && (drinkLabel === "CLOS TUE-BOEUF · Gamay" || drinkLabel === "CLOS TUE-BOEUF · Sauvignon Blanc");
  }
  return venueId === "venue-ie-n12339780852" && host === "maccurtainwine.ie" &&
    sourceUrl === "https://maccurtainwine.ie/menu/" && servingSize === undefined &&
    menuOnly === true && macCurtain.get(drinkLabel) === priceEur;
}

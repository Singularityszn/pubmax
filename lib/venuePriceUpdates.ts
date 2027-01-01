import { isClubMenuPrice, musicHall, reviewedBaseClub, roxy } from "@/lib/ukBaseClubs";
import { operatorColumnsForDisplay } from "@/lib/menuPriceColumns";
import { columnPriceLabel } from "@/lib/menuServingLabel";
import { meetsPublishedPintBand } from "@/lib/priceRowEligibility.mjs";
import { isSampleCoffee } from "@/lib/menuTerms";
import { hasReviewedMenuName } from "@/lib/reviewedMenuNames";
import { sharesRatingAcrossServings } from "@/lib/drinkMenuIdentity";
import { isDrinkCategory } from "@/lib/drinks";
import { contradictsLowNo, isNonAlcoholicDrink } from "@/lib/nonAlcoholicDrinks";
import { hasFoodWords, isNonDrinkBundleRow } from "@/lib/nonDrinkMenuItem.mjs";
import { isValidDrinkPriceUpdate, reviewedDrinkItemId } from "@/lib/drinkPriceUpdates";
// The observed price-update rows about ONE venue, as they ride on venue detail.
//
// The price-update packs and UK price bundle are national. The Drinks tab
// needs only the open pub's rows, so GET /api/venue/[id] scopes them server-side
// and carries them on the venue the sheet already fetches. The bundle reference
// owns the menu-adapter contract: public/data/uk_prices/README.md.
//
// AN UNREAD PACK IS NOT AN EMPTY ONE. The field is `null` when the server could
// not read a required pack or bundle, and `{ drink: [], food: [] }` when the
// reads succeeded and this pub has no row. Both draw the same menu today.
// A surface that wants to say "no sourced price" can tell them apart without
// asking a second time.

import { authoritativeBundleRows, isListedMenuRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

import type { DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import type { FoodPriceUpdate } from "@/lib/foodPriceUpdates";
import type { Venue } from "@/lib/venues";

export type VenuePriceUpdates = {
  drink: DrinkPriceUpdate[];
  food: FoodPriceUpdate[];
};

export type VenueWithPriceUpdates = Venue & {
  priceUpdates?: VenuePriceUpdates | null;
};

const NONE: VenuePriceUpdates = { drink: [], food: [] };

/** This venue's own overlay rows, or an empty pair when the detail carries none. */
export function venuePriceUpdatesOf(venue: Venue): VenuePriceUpdates {
  const updates = (venue as VenueWithPriceUpdates).priceUpdates;
  if (!updates) return NONE;
  return {
    drink: Array.isArray(updates.drink) ? updates.drink : [],
    food: Array.isArray(updates.food) ? updates.food : [],
  };
}

/** Shared callers can use these prices for rankings. Filter before the update drops the serving restriction. */
export function namedBundleMenuUpdates(rows: readonly UkPriceBundleRow[], now = Date.now()): DrinkPriceUpdate[] {
  return venueDisplayMenuUpdates(authoritativeBundleRows(rows).filter((row) => row.priceColumn === undefined), now);
}

/** Only the selected pub's own drinks menu may include a restricted listing. */
export function venueDisplayMenuUpdates(rows: readonly UkPriceBundleRow[], now = Date.now()): DrinkPriceUpdate[] {
  return operatorColumnsForDisplay(rows).flatMap((row) => {
    if (!isDrinkCategory(row.category) || !row.drinkLabel || !row.sourceUrl || !row.publisher || !isListedMenuRow(row)) return [];
    // A lone legacy column has no reliable menu context.
    if (row.priceColumn !== undefined && (!row.menuOnly || row.lane !== "site-harvest")) return [];
    if (!isMenuDrinkName(row, row.drinkLabel.trim())) return [];
    const servingSize = row.priceColumn === undefined ? row.servingSize : columnPriceLabel(row.priceColumn);
    const licence = row.lane === "listing-site" && row.venueId.startsWith("venue-ie-")
      ? "Third-party price report" : "Published menu price facts";
    const update: DrinkPriceUpdate = {
      venueKey: row.venueId, drinkName: row.drinkLabel, category: row.category, priceGbp: row.priceGbp,
      source: { label: row.publisher, url: row.sourceUrl, licence },
      observedAt: row.observedAt ?? "", lane: "publisher", ...(servingSize ? { servingSize } : {}),
    };
    if (row.abv !== undefined) update.abv = row.abv;
    if (row.assumedPint) update.assumedPint = true;
    if (row.pintRatingSize && servingSize && !sharesRatingAcrossServings(row.category)) {
      update.pintRatingSize = row.pintRatingSize;
    }
    // A tap descriptor can already be part of the drink name. Wine headings are separate.
    if (row.printedStyle && !row.drinkLabel.toLowerCase().includes(row.printedStyle.toLowerCase())) {
      update.style = row.printedStyle.charAt(0) + row.printedStyle.slice(1).toLowerCase();
    }
    // The exact beer search uses this same menu. Only a printed pint gets the low-price exception.
    if (row.menuOnly || (row.venueId.startsWith("venue-ie-") && row.category === "beer" && !meetsPublishedPintBand(row))) update.menuOnly = true;
    if (row.priceColumn !== undefined) update.priceColumn = row.priceColumn;
    // A glass and a bottle of one drink need their own rating ref. Coffee and
    // alcohol-free rows keep the legacy refs their ratings already use.
    const menuUpdate = update.servingSize && row.pintRatingSize !== null && !sharesRatingAcrossServings(row.category)
      ? { ...update, itemId: reviewedDrinkItemId(update) }
      : update;
    return isValidDrinkPriceUpdate(menuUpdate, now, true) ? [menuUpdate] : [];
  });
}

function isMenuDrinkName(row: UkPriceBundleRow, label: string): boolean {
  if (hasReviewedMenuName(row, label)) return !isNonDrinkBundleRow(row);
  // The operators print these spellings in their coffee sections. Keep each
  // ambiguous label tied to the exact menu and branch that supplied it.
  // Ignore a final (V) only for this check. Keep the printed label on the menu.
  if (row.category === "coffee" && !plainCoffeeLabel(label) && !plainCoffeeLabel(label.replace(/\s+\(V\)$/i, ""))) {
    if (row.lane !== "site-harvest") return false;
    if (label === "Coffee & Cream") return row.menuOnly === true && row.servingSize === "small" &&
      row.venueId === "venue-uk-w103835230" && row.sourceUrl === "https://www.cavellscafebar.com/menu-1";
    if (row.menuOnly && row.servingSize === "Not stated") {
      if (isSampleCoffee(row.venueId, row.sourceUrl, label)) return true;
      if (label === "Latte / Cappuccino") return row.venueId === "venue-bhm-1cnswoa" &&
        row.sourceUrl === "https://noelsbar.co.uk/wp-content/uploads/2026/07/Noels-Cocktail-2026-web_compressed.pdf";
      if (label === "Baby Chino") return row.venueId === "venue-uk-w525169089" &&
        row.sourceUrl === "https://bullsheadinn.com/wp-content/uploads/2024/05/DRINKS-MENU-Bulls-Head-Inn-_May-2024_FINAL.pdf";
      if (label === "Cappuccino/Latte/Flat White") return row.venueId === "venue-uk-n471965689" &&
        row.sourceUrl === "https://redlionathellidon.co.uk/wp21/wp-content/uploads/2026/06/THE-RED-LION-DRINKS-MENU-JUNE-2026.pdf";
      if (label === "Arabic Coffee") return row.venueId === "venue-uk-w1382889062" &&
        row.sourceUrl === "https://northstarshishalounge.co.uk/menu/";
      if (label === "Latte Fredo") return row.venueId === "venue-uk-n4508695278" &&
        row.sourceUrl === "https://laperitivoliverpool.co.uk/wp-content/uploads/2025/08/Lap_DrinksMenu_April2025.pdf";
    }
    if (label === "Americano / Flat White" || label === "Cappuccino / Latte") {
      return row.venueId === musicHall.id && row.sourceUrl === musicHall.menu;
    }
    if (label === "BIANCO") return row.venueId === "venue-uk-n4917918321" &&
      row.sourceUrl === "http://bar-termini-soho.com/menu";
    if (label === "Cafeteria") return row.venueId === "venue-uk-n956476073" &&
      row.sourceUrl === "https://menus.the-roseandcrown.co.uk/menu/dessert-menu/";
    if (label === "Cafe Late") return row.venueId === "venue-uk-n664554062" &&
      row.sourceUrl === "https://thewhalleywinebar.com/menus/wwb-drinks-menu.pdf";
    return label === "Late" && row.venueId === "venue-uk-n531918990" &&
      row.sourceUrl === "https://www.stackpoleinn.co.uk/pdf/5e269ef2578c2863aae6f5e6b445ac64.pdf";
  }
  // A reviewed wine table can give a complete name in lowercase, including iVersi.
  const listedWine = row.category === "wine" && row.lane === "listing-site" && row.publisher === "PubWatch UK" && !hasFoodWords(label) &&
    /^https:\/\/pubwatchuk\.co\.uk\/[a-z-]+\/venue\/[a-z0-9-]+--[nwr]\d+$/.test(row.sourceUrl ?? "");
  const abbreviatedWine = row.category === "wine" && /^'[A-Z]' [A-Z][a-z]/.test(label);
  if (isNonDrinkBundleRow(row)) return false;
  if (/^[^\p{L}\p{N}]/u.test(label) && !abbreviatedWine && !printedOperatorName(row, label)) return false;
  if (/^\p{Ll}/u.test(label) && !listedWine && !printedOperatorName(row, label)) return false;
  if (row.category === "alcohol-free" && !isEligibleNoLowLabel(label, row.servingSize)) {
    return reviewedAlcoholFreeLabel(row, label);
  }
  return true;
}

function reviewedAlcoholFreeLabel(row: UkPriceBundleRow, label: string): boolean {
  if (row.lane !== "site-harvest") return false;
  if (label === "NO-MOJITO") return row.menuOnly === true && row.servingSize === "Mocktail" &&
    row.venueId === "venue-lds-fmcfis" && row.sourceUrl === "https://napoleons-casinos.co.uk/the-casinos/leeds/food-and-drink/drinks-menu/";
  const club = reviewedBaseClub(row.venueId);
  if (club && "documentDate" in club) return isClubMenuPrice(row);
  if (row.venueId === roxy.id && row.sourceUrl === roxy.menu && row.menuOnly && row.servingSize === "Mocktail") {
    return ["PINEAPPLE+CARAMEL DAIQUIRI", "ROMCOM", "PINK LADY", "ANYTIME SOUR", "STRAWBERRY BUBBLE"].includes(label);
  }
  // The recipe lists non-alcoholic spiced rum and ginger liqueur on this page.
  if (label === "Mango non rum punch" && row.menuOnly && row.servingSize === "Not stated") {
    return row.venueId === "venue-uk-n3896538607" &&
      row.sourceUrl === "https://soakcocktailco.co.uk/wp-content/uploads/2025/11/S.O.A.K-cocktail-menu-25-26.pdf";
  }
  // These menus use the same names for alcohol-free drinks as other bars use for cocktails.
  if (row.menuOnly && row.servingSize === "Not stated") {
    if (row.venueId === "venue-uk-n2153099992" && row.sourceUrl === "https://eliosedinburgh.com/assets/elios-drinks-menu.pdf") {
      return label === "Nojito" || label === "Thornless";
    }
    if (row.venueId === "venue-uk-n4238118004" &&
        row.sourceUrl === "https://themayfieldseamer.co.uk/images/menus/67838_Mayfield_Drinks_Menu_MAY26_v2.pdf") {
      return label === "Tropica-No";
    }
    if (row.venueId === "venue-uk-n2198889192" &&
        row.sourceUrl === "https://pennylanenottingham.com/wp-content/uploads/2026/07/drinks-V6-2.pdf") {
      return label === "Mojito" || label === "Margarita";
    }
    if (row.venueId === "venue-uk-n5284195126" && row.sourceUrl === "https://www.dreeltavern.co.uk/DRINKSMay25.pdf") {
      return label === "Mayjito" || label === "Feragaia";
    }
    if (row.venueId === "venue-uk-n298851585" &&
        row.sourceUrl === "https://thelabcambridge.com/wp-content/uploads/2022/07/TheLab_OnlineMenu.pdf") {
      return label === "PEGASUS" || label === "OPHELIA";
    }
    if (row.venueId === "venue-uk-n1436096930" && row.sourceUrl === "https://hinterland.bar/food-drink") {
      return ["Margarita", "Mule", "Highball", "Spritz"].includes(label);
    }
    if (row.venueId === "venue-uk-n815265120" && row.sourceUrl === "http://www.69colebrookerow.com/menu") {
      return label === "Pandino";
    }
  }
  // The operator priced the whole line. Other headings cannot supply prices.
  if (row.menuOnly && label === "Alcohol-free Beer" && row.servingSize === "Bottle") {
    return row.venueId === "venue-uk-n4202306994" && row.priceGbp === 3 &&
      row.sourceUrl === "https://www.gilbertscafebar.com/menu";
  }
  if (row.menuOnly && label === "Mocktails (virgin mojito, sex on the beach, aperol, hugo, campari)") {
    return row.venueId === "venue-uk-n11763544589" && row.servingSize === "Not stated" && row.priceGbp === 7 &&
      row.sourceUrl === "https://paisawinebar.com/wp-content/uploads/2026/11/MenuShortBottle-6.pdf";
  }
  return alcoholFreeMenus.some(([name, receipt]) =>
    name === label && receipt.venueId === row.venueId && receipt.sourceUrl === row.sourceUrl);
}

// Different venues use the same mocktail names. Match all three fields.
const alcoholFreeMenus = [
  ["Virgin Rum Punch", { venueId: musicHall.id, sourceUrl: musicHall.menu }],
  ["Nojito", {
    venueId: "venue-uk-n8718393385",
    sourceUrl: "https://www.crabandbeacon.com/dining/cocktail-menu",
  }],
  ["Nojito", {
    venueId: "venue-uk-w355813190",
    sourceUrl: "https://www.dukebar.com/menu/menu.pdf",
  }],
  ["No Tequila Sunrise", {
    venueId: "venue-uk-w749898372",
    sourceUrl: "https://bartcr.com/menu/",
  }],
  ["Summit", {
    venueId: "venue-uk-n12591246001",
    sourceUrl: "https://static1.squarespace.com/static/60d44fac90b59c70d342d361/t/6b1fc4effaf0f646c9e54045/1797244143746/PDF+Menu+for+Sales.pdf",
  }],
  ["Nojito", {
    venueId: "venue-uk-n5621670821",
    sourceUrl: "https://orielsexeter.co.uk/wp-content/uploads/2026/05/NEW-COCKTAIL-MENUS-May.pdf",
  }],
  ["Greenhouse", {
    venueId: "venue-uk-n6432683138",
    sourceUrl: "https://www.clementineandco.co.uk/full-menu.html",
  }],
  ["Paloma Tequila Free", {
    venueId: "venue-uk-n334369944",
    sourceUrl: "https://starinshoreditch.co.uk/wp-content/uploads/2026/07/SIS-Cocktail-Menu-Spring-2026.pdf",
  }],
  ["Cinderella", {
    venueId: "venue-uk-n5349615442",
    sourceUrl: "https://thecrownwoodstock.com/menus/drinks.pdf",
  }],
  ["No-RumTing", {
    venueId: "venue-uk-w360900233",
    sourceUrl: "https://britishoakalehouse.co.uk/wp-content/uploads/2026/08/BO-Drinks-Menu-26.pdf",
  }],
  ["Caleno Light & Zesty Gin", {
    venueId: "venue-uk-w140155909",
    sourceUrl: "https://thespiritvaults.co.uk/wp-content/uploads/2026/10/The-Spirit-Vaults-Drinks-Selection-Wine-Menu-2026.pdf",
  }],
  ["Gin-gle Bell Fizz", {
    venueId: "venue-uk-w62235164",
    sourceUrl: "https://www.inapub.co.uk/uploads/dbfiles/d1852c01de9e4f95a8bb6aa9a052bc5e.pdf",
  }],
  ["Apple-jito", {
    venueId: "venue-uk-w116932213",
    sourceUrl: "https://www.idealcollection.co.uk/app/uploads/2019/01/WH-Drinks-List-2.pdf",
  }],
  ["COSMOTINI", {
    venueId: "venue-uk-n6231357280",
    sourceUrl: "https://granthamarms.co.uk/wp-content/uploads/2025/10/Cocktail-Menu.pdf",
  }],
  ["Cos-NO-Politan", {
    venueId: "venue-bhm-hga1mv",
    sourceUrl: "https://thebuttonfactorybirmingham.co.uk/wp-content/uploads/Button-Factory-Drinks-Booklet-Birmingham-Core-26.pdf",
  }],
  ["FREEDAMM", {
    venueId: "venue-uk-w251749849",
    sourceUrl: "https://www.realalefinder.com/beerboard/?the-victoria-inn-derby",
  }],
  ["Lyres London Gin Zero", {
    venueId: "venue-mcr-18ruxxm",
    sourceUrl: "https://www.veromoderno.co.uk/_files/ugd/163d91_3b85d579f1d74045b5f21dc0c27f8d9d.pdf",
  }],
  ["NOJITO", {
    venueId: "venue-uk-w283441574",
    sourceUrl: "https://steamin-billy.co.uk/wp-content/uploads/2026/10/Wine-List-2026.pdf",
  }],
  ["No-Groni", {
    venueId: "venue-uk-w1305841113",
    sourceUrl: "https://s40091.pcdn.co/uk/stevenage/wp-content/uploads/sites/32/2024/08/Stevenage-Drinks-Menu-compressed.pdf",
  }],
] as const;

// Keep printed casing and punctuation on complete drink names. A lowercase
// description or a heading from an unreviewed page is still not a menu item.
function printedOperatorName(row: UkPriceBundleRow, label: string): boolean {
  if (row.lane !== "site-harvest") return false;
  if (row.category === "coffee") return plainCoffeeLabel(label);
  if (row.category === "cocktail" && row.venueId === "venue-uk-n12349017101") {
    return label === "...Away" && row.sourceUrl === "https://thethinwhiteduke.london/bar-menu";
  }
  if (row.category === "soft-drink" && row.venueId === "venue-uk-n3979754020" &&
      row.sourceUrl === "https://www.wallop.me.uk/drinks-menu") {
    return /^(?:(?:luxury )?hot choc|(?:matcha|chai|beetroot|turmeric) latte|mushroom magic)$/.test(label);
  }
  if (row.category === "other") return /^(?:breakfast decaf|earl grey|english breakfast|green|peppermint) tea$/.test(label);
  if (row.category === "whisky") return label === "anCnoc Peated Sherry" || label === "anCnoc 12yo";
  if (row.category === "soft-drink") return label === "‘Wenlock’ bottled water" && row.servingSize === "750ml bottle";
  if (row.category !== "wine" || hasFoodWords(label)) return false;
  if (row.venueId === "venue-cam-1ljdrs7" && row.sourceUrl === "https://www.thecornerhousepub.co/menus/drinks-menu.pdf") {
    return row.servingSize === "Bottle" && (label === "d’A Viognier" || label === "d’A Malbec");
  }
  if (row.venueId === "venue-uk-n3320744028" &&
      row.sourceUrl === "https://ballsbrothersaustinfriars.co.uk/wp-content/uploads/Austin-Friars-Drinks-Booklet-City-2026-1.pdf") {
    return label === "“Salamandre”, Chateau Saint-Cyrgues" || label === "`AWAKE` Bianco, The Wine Love";
  }
  if (row.venueId === "venue-uk-w393881994") {
    if (row.sourceUrl === "https://theharearms.co.uk/red-wines/") {
      return label === "“EL BOMBERO” Carinena, Spain, 15%" ||
        label === "“AMARONE” della Valpolicella, 2003 Le Vigne di Turano, Saltari, Italy 15%";
    }
    if (row.sourceUrl === "https://theharearms.co.uk/white-wines/") {
      return label === "“OUTBACK CHASE” CHARDONNAY, S.E.Australia, 12.5%";
    }
  }
  if (/^d['’]\p{Lu}\p{Ll}/u.test(label) || label === "#Lou by Peyrassol Rosé") return true;
  if (label === "pocket watch shiraz- AU" || label === "champagne Nicholas Courtin brut") return true;
  if (row.venueId === "venue-uk-w544749130" && row.servingSize === "750ml bottle") {
    return label === "#BIO Organic Prosecco" || label === "“When Life Gives You Oranges” Vin Orange";
  }
  if (row.venueId !== "venue-uk-w313124575" && row.venueId !== "venue-uk-w734392870") return false;
  if (label === "'Pique & Mixe' Piquepoul/Terret, Languedoc-Roussillon, France, 2025") return true;
  return row.servingSize === "50ml of each wine" && /^(?:reds|whites|rosé & orange) tasting flight\b/.test(label);
}

function isEligibleNoLowLabel(label: string, servingSize: string | undefined): boolean {
  // A large pack in a label does not establish the serving sold at this price.
  if (!servingSize && /\b(?:[7-9]\d\s*cl|[7-9]\d{2}\s*ml)\b/i.test(label)) return false;
  if (/^(?:non[- ]alcoholic|alcohol[- ]free)(?:\s+(?:bottles?|beers?|wines?|drinks?))*$/i.test(label) || /\b(?:price range|beer and cider|sparkling wines|mocktails)\b/i.test(label)) return false;
  // These exact names appear under no-alcohol headings on the operator menus.
  const namedNoLow = /^(?:no-jito|marg-no-rita|nozeco|clean co clean t tequila|strykk not gin|botivo|tanqueray zero gin)$/i.test(label);
  if (!namedNoLow && !isNonAlcoholicDrink(label) &&
      (!/\s/.test(label) || /\b(?:sherry|liqueur|tequila|vodka|gin|rum|whisk[ey]+)\b/i.test(label))) return false;
  return !contradictsLowNo(label);
}

// Keep the operator's spelling. A coffee section can also contain liqueurs.
const plainCoffeeNames = [
  /^(?:hot (?:americano|latte|mocha)|americano black coffee|(?:espresso|mocha) coffee)$/i,
  /^(?:doppio|double espresso machiato)$/i,
  /^(?:flat-white|café-mocha|ice latte|mocha with cream|casa espresso french press)$/i,
  /^(?:single|double) espresso or macchiato$/i,
  /^illy (?:cappuccino|(?:double )?espresso|flat white|latte)$/i,
  /^(?:bicerin|caffe shakerato|dirty chai|greek frappé|chocco-latte|choccoccino)$/i,
  /^(?:caramel nutcracker|toffee nut crunch) latte$/i,
  /^(?:regular coffee|iced cappucino|(?:ferrero rocher|(?:iced )?pistachio|turmeric) latte)$/i,
  /^(?:cold brew(?: tonic)?|(?:long|short) black|dbl espresso|spanish latte|piccolo)$/i,
  /^(?:canton blend filter|milky|fresh ground|fresh brewed|expresso) coffee$/i,
  /^(?:(?:large|regular|gingerbread|flavoured|lavender) latte|regular cappuccino|americano with (?:hot|cold) milk)$/i,
  /^(?:(?:hot|iced) dirty chai latte|peppermint mocha|café-latte)$/i,
  /^café (?:solo \/ doble|cortado|bombón|con leche|macchiato)$/i,
  /^cappuccino - (?:caramel|hazelnut|vanilla|gingerbread|pumpkin spiced)$/i,
  /^(?:expresso|flat whites|flat white coffee|plain latte|white coffee decaff)$/i,
  /^(?:americano with pouring cream|flat black|black tonic|ristretto|iced (?:black|white)|mocca)$/i,
  /^(?:(?:black|white) coffee \((?:regular|decaf)\)|caramel iced coffee|cafeti[èe]re coffee)$/i,
  /^(?:iced oat vanilla latte|(?:tiramisu iced coffee|vanilla iced latte|iced biscoff® latte) \(V\))$/i,
  /^jimmy['’]s iced coffee (?:original|caramel) 275ml$/i,
  /^(?:ice coffee|dry or long macchiato|salted caramel iced latte|espresso (?:single|double|macchiato)|coffee latte)$/i,
  /^(?:(?:three peaks blend )?cafeti[èe]re|cup of coffee|capuccino|cappucino|decaff(?:e)?inated coffee|turkish coffee)$/i,
  /^(?:black\/americano coffee|americano (?:w\/|with )milk)$/i,
  /^(?:dirty chai latte|(?:americano|(?:cream )?floater) coffee)$/i,
  /^(?:(?:pumpkin spiced?|ginger & cinnamon|sticky toffee) latte|gingerbread cappuccino)$/i,
  /^(?:classic|matcha|pistachio|tiramisu|toffee|ube vanilla) iced latte$/i,
  /^(?:pot of filter coffee|iced coffee \/ latte|mocha \(milk or dark\))$/i,
  /^(?:americano \((?:black|milk)\)|white chocolate mocha|iced spanish latte)$/i,
  /^(?:(?:double )?machiato|dirty macha \(coffee\))$/i,
  /^(?:iced )?caramel macchiato$/i,
  /^(?:decaf )?iced (?:black|white|milky|oat drink) coffee$/i,
  /^iced (?:biscoff latte|vanilla latte - oat drink)$/i,
  /^(?:(?:decaf|large) )?(?:white|black|oat drink|decaff) americano$/i,
  /^(?:americano white|decaf cappucino|lavazza decaf coffee|large (?:cafe latte|cappuccino|mocha|espresso))$/i,
  /^(?:latte macchiato|double espresso macchiato|café americano|caff[eéè] (?:latte|mocha))$/i,
  /^(?:hazelnut|toffee nut) latte$/i,
  /^(?:iced )?(?:caramel|vanilla) latte$/i,
  /^(?:mochaccino|(?:black|white) coffee|instant coffee|taylor['’]s coffee|cafeti[èe]re for (?:one|two))$/i,
  /^(?:coffee \(cafeti[èe]re\)|selections of coffees)$/i,
  /^(?:fresh filter coffee|caf[ée] (?:latte|mocha(?: \(no cream\))?))$/i,
  /^(?:(?:black|white|black \/white) americano|americano (?:black|white)|iced black coffee)$/i,
  /^(?:(?:single|double|iced|filter|decaf|oat)\s+){0,2}(?:espresso|americano|cappuccino|latte|flat white|mocha|matcha(?: latte)?|macchiato|cortado|coffee)$/i,
];

function plainCoffeeLabel(label: string): boolean {
  const name = label.trim();
  return plainCoffeeNames.some((pattern) => pattern.test(name));
}

// ONE BUNDLE, EVERY PRICE WE HOLD, AND EACH ROW SAYS WHAT IT IS WORTH.
// public/data/uk_prices/README.md owns the lane producers and row reference.
// Each lane owns its reading rules. The bundle lets a reader ask what we hold
// about one pub without combining the lane files itself.
// Each row retains its source, observation day and standing from lib/priceTier.ts.
// scripts/build_uk_price_bundle.mjs gathers the rows. This parser governs their use.
// Estimates cannot set pin colour, cheapest-pint rankings, price bands or the Pint Index.
// lib/priceAuthorityLint.mjs fences the estimate engine. Readers that need an observed figure
// use authoritativeBundleRows. Other readers keep the standing beside each row.

import { isClubMenuPrice, isClubMenuSource, reviewedBaseClub } from "@/lib/ukBaseClubs";
import { bundleLabelLimit, validRestaurantListing } from "@/lib/restaurantMenuPrice.mjs";
import { archivedMenuDocument } from "@/lib/datedMenuServings";
import { reviewedIrishTapMeasure, reviewedIrishWineMeasure } from "@/lib/irishMenuReadings";
import { hasRestrictedMenuColumn, hasRestrictedMenuMeasure, menuOnlyVenue } from "@/lib/menuTerms";
import { isBranchBeerMenu, isOperatorMenuOnlyServing, hasValidDirectoryRestriction, isWetherspoonPricePage } from "@/lib/branchPriceSource";
import { cheapestDrinkOfNewestReading, priceObservationSupersedes } from "@/lib/priceObservationDate";
import { bundleRowDedupeDrinkKey, hasValidOperatorDetails, isValidBundleDrinkSubtypeForRow } from "@/lib/bundleDrinkFields";
import { irishBeerPintKey, type IrishPintRatings } from "@/lib/newestBeerPrice";
import {
  type EstimatedPriceInput, type ListedPriceInput,
  type PriceStanding, type PriceStandingDecision,
  priceStandingFor,
  standingCarriesAuthority,
} from "@/lib/priceTier";
import { isBeerPintBundleRow } from "@/lib/beerPintServing";
import { isCocktailRecipe, isNonDrinkBundleRow } from "@/lib/nonDrinkMenuItem.mjs";
import { isExcludedOperatorReading } from "@/lib/excludedOperatorReadings";
import { expandUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { UNNAMED_BEER_LINES } from "@/lib/unnamedBeerLines";

export { UK_PRICE_BUNDLE_VERSION } from "@/lib/ukPriceBundleStorage";

/**
 * Which lane a row came down. This is PROVENANCE, not authority: the standing
 * says how good the row is, and the lane says who produced it, so a coverage
 * report can identify the source without re-evaluating its prices.
 */
const UK_PRICE_BUNDLE_LANES = [
  // A pub's or a chain's own website, read by scripts/harvest/uk-prices.
  "site-harvest",
  // The reviewed drink-price publish, public/data/drink_price_updates.
  "drink-price-update",
  // A third party's price index read under its own registry exception
  // (lib/harvest/sourceRegistry.ts, kind `price-listing`). Listed, never confirmed.
  "listing-site",
  // Modelled here from lib/priceEstimate.ts. Never published by anybody.
  "estimate",
] as const;
export type UkPriceBundleLane = (typeof UK_PRICE_BUNDLE_LANES)[number];

export type UkPriceBundleRow = IrishPintRatings & {
  /** A menu-only restaurant or a curated or national venue. */
  venueId: string;
  /** The pub's own name as its lane stated it, for a report a human reads. */
  name: string | null;
  /** A `lib/drinks.ts` category. Kept a string here so this module stays a leaf. */
  category: string;
  priceGbp: number;
  lane: UkPriceBundleLane;
  standing: PriceStanding;
  /** The page that published the figure. Present on every `listed` row. */
  sourceUrl: string | null;
  /** The publisher's own name, where the lane recorded one. */
  publisher: string | null;
  /** The day the figure was observed, or the day an estimate was modelled. */
  observedAt: string;
  /** Present only on an estimate, and what makes it answerable. */
  basis: string | null;
  sampleSize: number | null;
  /** How many operators an estimate's basis rests on. Owed by every non-beer estimate. */
  operatorCount?: number;
  drinkLabel?: string;
  restaurantSection?: string;
  restaurantTerms?: string;
  guestAleVenueId?: string; // The rotating table must still belong to its original branch after alias resolution.
  printedStyle?: string;
  abv?: number;
  servingSize?: string;
  assumedPint?: true; // A pint by default, with no measure printed on the menu.
  priceColumn?: number;
  /** Display-only listings do not supply price comparisons or estimates. */
  menuOnly?: true;
  /** Closed subtype from lib/drinkSubtypes.ts when the label classifies; never guessed. */
  drinkSubtype?: string;
  /**
   * Where a `venue-uk-` pub with a subtype row stands, from the ledger row's own
   * point, and the London borough that point is in. All three or none, and only
   * inside London: a base pub has no curated record to place it, so this is
   * what lets a London subtype view rank it.
   */
  lat?: number;
  lng?: number;
  londonBorough?: string;
};

function menuMisreads(sourceUrl: string, observedAt: string, prices: Record<string, number>) {
  return Object.entries(prices).map(([category, priceGbp]) => ({ sourceUrl, observedAt, category, priceGbp }));
}

const watermansMenu = {
  sourceUrl: "https://watermanstw9.co.uk/menu",
  observedAt: "2026-10-18T20:50:36.867Z",
};

/**
 * These reviewed claims have a category contradiction, insufficient evidence
 * of a full pint, or a truncated price. Keep the observations
 * in site_harvest.jsonl for audit. Match the source and printed item as well
 * as category and price so other drinks on these menus still publish.
 */
const CATEGORY_QUARANTINE: ReadonlyArray<
  Pick<UkPriceBundleRow, "sourceUrl" | "category" | "priceGbp" | "drinkLabel"> & Partial<Pick<UkPriceBundleRow, "observedAt" | "servingSize">>
> = [
  // The ingredients end the £10 Rhubarb & Ginger Bramble. The next
  // heading prices mocktails, including Gibraltar Sunrise, at £7.
  {
    sourceUrl: "https://gibraltarrocktynemouth.co.uk/drink/cocktails", observedAt: "2026-09-04T14:15:10.986Z",
    category: "gin", priceGbp: 7,
    drinkLabel: "& Ginger Gin, Lemon Juice, Ginger Syrup, Fresh Blackberries MOCKTAILS MOCKTAILS",
  },
  // Old category-only readings from cocktail menus. The Geordie Star pint
  // list is a student deal. Granville’s Dark & Stormy uses ginger beer,
  // and Nauticus lists beer as a cocktail ingredient. The other amounts
  // belong to recipes, offers or a now-named 125ml glass of Merlot.
  ...menuMisreads("https://www.geordiestar.co.uk/s/sports-bar-newcastle-cocktail-menu.pdf", "2026-09-04T17:44:52.744Z", {
    beer: 3.5, gin: 7.5, rum: 8.5, shot: 8, "soft-drink": 7, vodka: 6.95,
  }),
  ...menuMisreads("https://www.granvilleshouse.co.uk/s/Granvilles_Menu_Aug_2025.pdf", "2026-09-04T17:41:54.473Z", {
    beer: 8, cocktail: 6.5, gin: 9, rum: 8, vodka: 8.5, wine: 4.1,
  }),
  ...menuMisreads("http://www.nauticusbar.co.uk/i/pdf/Nauticus_Menu_Vol5.pdf", "2026-09-04T17:46:33.808Z", {
    beer: 8, gin: 12, vodka: 12, whisky: 8, wine: 8,
  }),
  // These five retail collections sell packaged beer. The sixth price
  // was for the August bank holiday festival at the Jolly Coopers.
  // Scope each exclusion to the original unnamed, unmeasured reading.
  { sourceUrl: "https://www.gravitywellbrewing.co.uk/collections/beer-for-national-delivery", observedAt: "2026-09-04T13:46:59.496Z", category: "beer", priceGbp: 4.1 },
  { sourceUrl: "https://www.brinkburnbrewery.co.uk/collections/all-our-beer", observedAt: "2026-09-04T14:14:45.205Z", category: "beer", priceGbp: 4.5 },
  { sourceUrl: "https://nordbottleshop.co.uk/collections/beer", observedAt: "2026-09-04T14:15:14.155Z", category: "beer", priceGbp: 4 },
  { sourceUrl: "https://cloudwaterbrew.co/collections/cloudwater-barrel-project-programme", observedAt: "2026-09-04T13:42:26.910Z", category: "beer", priceGbp: 11 },
  { sourceUrl: "https://fullcirclebrew.co.uk/collections/all-craft-beers", observedAt: "2026-09-04T14:14:40.306Z", category: "beer", priceGbp: 3.65 },
  { sourceUrl: "http://jollycoopers.co.uk/beerfestival", observedAt: "2026-09-21T18:18:09.102Z", category: "beer", priceGbp: 6 },
  { sourceUrl: "https://pressuredropbrewing.co.uk/collections/beers", category: "beer", priceGbp: 3.85, drinkLabel: "Pale Fire 4.8% Pale Ale Pale Fire 4.8% Pale Ale" },
  { sourceUrl: "https://www.theploughstjohnshill.co.uk/the-bar/", category: "gin", priceGbp: 9, drinkLabel: "0% Tropical Negroni Three Spirit Livener, Lyres Italian Spritz, Tanqueray 0.0%" },
  { sourceUrl: "https://www.theploughstjohnshill.co.uk/the-bar/", category: "shot", priceGbp: 12, drinkLabel: "1.50 Picante Spritz Altos Plata tequila, Beesou honey, green chilli, lime, soda" },
  { sourceUrl: "https://www.theploughstjohnshill.co.uk/the-bar/", category: "whisky", priceGbp: 10, drinkLabel: "ary Absolut Tabasco Vodka, Tomato Juice, Worcestershire Sauce, Spices, Rosemary" },
  { sourceUrl: "https://www.theploughstjohnshill.co.uk/the-bar/", category: "wine", priceGbp: 5.35, drinkLabel: "Pineapple & Yuzu Pineapple, coconut, apple, yuzu, soda 86kcal" },
  { sourceUrl: "https://www.theguardhousewoolwich.co.uk/food-and-drink/", category: "cocktail", priceGbp: 8, drinkLabel: "Berry Hugo 0.0% Three Spirit Livener 0.0%, Watermelon, Elderflower, Soda 93kcal" },
  { sourceUrl: "https://georgeanddragonacton.co.uk/drinks-menu", category: "wine", priceGbp: 3, drinkLabel: "Frobishers Juice (250ml)" },
  { sourceUrl: "https://www.spreadeaglewandsworth.co.uk/food-drinks/", category: "wine", priceGbp: 5.4, drinkLabel: "Raspberry Elderflower, apple juice, Fever-Tree raspberry & orange blossom soda" },
  { sourceUrl: "https://www.owlandpussycatshoreditch.com/food-drink/", category: "wine", priceGbp: 5.5, drinkLabel: "Elderflower & Raspberry Cooler Orange Blossom, Raspberry, Elderflower, and Soda" },
  { sourceUrl: "https://www.whitehart-ford.com/food-drink/", category: "wine", priceGbp: 4.6, drinkLabel: "60 Elderflower & Raspberry Orange Blossom, Raspberry, Elderflower, Soda 88 kcal" },
  { sourceUrl: "https://www.almawandsworth.com/food-drink/", category: "wine", priceGbp: 5.4, drinkLabel: "Elderflower & Raspberry Orange blossom, elderflower, raspberry, soda / 88 Kcal" },
  { sourceUrl: "https://www.thedukeofwellingtonpub.com/food-and-drinks?menu=spritz", category: "wine", priceGbp: 4, drinkLabel: "om, Raspberry, Elderflower, Soda 88kcal Light & Sparkling (AF) Raspberry & Rose" },
  { sourceUrl: "https://www.cockandbottlew11.com/food-drink?menu=spritz-menu", category: "wine", priceGbp: 4.45, drinkLabel: "om, Raspberry, Elderflower, Soda 88kcal Light & Sparkling (AF) Raspberry & Rose" },
  { sourceUrl: "https://www.theprideofpaddington.co.uk/food-drink/", category: "wine", priceGbp: 3.95, drinkLabel: "50 Elderflower & Raspberry Cooler Orange Blossom, Raspbberry, Elderflower, Soda" },
  // Exa-found London sites, 2026-10-18. A spirit, a water and an energy drink
  // filed under a beer heading, and the half column of a "½ Pint Pint" pair the
  // bare-pair rule cannot see because the pair is not near two to one.
  { sourceUrl: "https://blackcapcamden.co.uk", category: "beer", priceGbp: 11, drinkLabel: "Brandy Remy Martin 1738" },
  { sourceUrl: "https://blackcapcamden.co.uk", category: "beer", priceGbp: 2.8, drinkLabel: "Draft Soft Drinks (spirit mixer) FOC Harrogate Water Sparkling" },
  // The menu prints an em dash in this label. The key is built from the code
  // point so the source's own character matches without a dash in our copy.
  { sourceUrl: "https://blackcapcamden.co.uk", category: "beer", priceGbp: 3.5, drinkLabel: `Red Bull ${String.fromCodePoint(0x2014)} All Flavours` },
  { sourceUrl: "https://theblacksmithsse16.com/drink", category: "beer", priceGbp: 4.5, drinkLabel: "Pint Pint London Pride 4.1%" },
  // The Blue Monk lists cans, 0% beers and Cantillon lambics side by side, and
  // the keyless reader filed them under the wrong heading. An unlabelled row is
  // matched by its figure: the page states that figure only for the drink named.
  { sourceUrl: "https://www.thebluemonklondon.com/bar", category: "alcohol-free", priceGbp: 5.25, drinkLabel: "Freddie's Hard Iced Tea Lemon" },
  { sourceUrl: "https://www.thebluemonklondon.com/bar", category: "alcohol-free", priceGbp: 5.5, drinkLabel: "Pabst Blue Ribbon" },
  { sourceUrl: "https://www.thebluemonklondon.com/bar", category: "alcohol-free", priceGbp: 5.5, drinkLabel: "Warsteiner Pilsener" },
  { sourceUrl: "https://www.thebluemonklondon.com/bar", category: "beer", priceGbp: 3.75 },
  { sourceUrl: "https://www.thebluemonklondon.com/bar", category: "beer", priceGbp: 4.5, drinkLabel: "Athletic Run Wild IPA" },
  { sourceUrl: "https://www.thebluemonklondon.com/bar", category: "cocktail", priceGbp: 6.5 },
  { sourceUrl: "https://www.thebluemonklondon.com/bar", category: "cocktail", priceGbp: 7.2, drinkLabel: "Newbarns Blackcurrant & Lemon Sour 1/2pint 4%" },
  { sourceUrl: "https://www.thebluemonklondon.com/bar", category: "wine", priceGbp: 16.4, drinkLabel: "Cantillon Gueuze" },
  { sourceUrl: "https://www.thebluemonklondon.com/bar", category: "wine", priceGbp: 12.15, drinkLabel: "Cantillon Rose de Gambrinus 37.5cl" },
  { sourceUrl: "https://www.thebluemonklondon.com/bar", category: "wine", priceGbp: 12.15 },
  // An 11% Aperol filed as alcohol-free. A 0.05% or 0.5% beer stays beer: only
  // an exact zero strength or alcohol-free wording files as alcohol-free.
  { sourceUrl: "https://blackcapcamden.co.uk", category: "alcohol-free", priceGbp: 6.5, drinkLabel: "Aperol 11%" },
  // A liqueur filed as coffee, a witbier as a soft drink, desserts as wine, and
  // a calorie line that is the elderflower spritz already quarantined above.
  { sourceUrl: "https://blackcapcamden.co.uk", category: "coffee", priceGbp: 5, drinkLabel: "Kahlúa Coffee Liqueur 16%" },
  { sourceUrl: "https://blackcapcamden.co.uk", category: "coffee", priceGbp: 6.5, drinkLabel: "Malibu 18%" },
  { sourceUrl: "https://blackcapcamden.co.uk", category: "soft-drink", priceGbp: 7, drinkLabel: "Queer Flowers Belgian Witbier 4%" },
  { sourceUrl: "https://www.thehandinhandwimbledon.co.uk/food-drink/", observedAt: "2026-09-21T18:22:05.247Z", category: "soft-drink", priceGbp: 5.65, drinkLabel: "Corona 4.5% Mexico" },
  // The October Watermans extract priced alcohol-free Peroni as beer,
  // picked up oyster prices and headings, and classified cocktails by a
  // single ingredient. Keep the other drinks and all later observations.
  ...menuMisreads(watermansMenu.sourceUrl, watermansMenu.observedAt, { beer: 4.5, cocktail: 12, gin: 12, whisky: 14, wine: 3 }),
  { ...watermansMenu, category: "cocktail", priceGbp: 11, drinkLabel: "CLASSIC COCKTAILS" },
  { ...watermansMenu, category: "wine", priceGbp: 9, drinkLabel: "CHAMPAGNE" },
  { ...watermansMenu, category: "wine", priceGbp: 3, drinkLabel: "Natural:" },
  { ...watermansMenu, category: "wine", priceGbp: 12, drinkLabel: "French 75 Beefeater Gin, Lemon, Sugar, Champagne" },
  { ...watermansMenu, category: "wine", priceGbp: 12, drinkLabel: "Kir Royale Crème de Cassis, Prosecco" },
  { ...watermansMenu, category: "wine", priceGbp: 13, drinkLabel: "Lee-Roy Absolut Vodka, Lychee Liqueur, Rose Syrup, Citrus" },
  { ...watermansMenu, category: "whisky", priceGbp: 14, drinkLabel: "Irish Maid Jameson Whisky, St-Germain, Lemon, Cucumber" },
  { ...watermansMenu, category: "whisky", priceGbp: 12, drinkLabel: "Manhattan Bulleit Rye Whisky, Sweet Vermouth, Angostura" },
  { sourceUrl: "https://watermanstw9.co.uk/menu", category: "wine", priceGbp: 7, drinkLabel: "Ice Cream Vanilla, Chocolate or Pistachio (v/gf)" },
  { sourceUrl: "https://watermanstw9.co.uk/menu", category: "wine", priceGbp: 7, drinkLabel: "Sorbet Lemon or Raspberry (v/gf)" },
  { sourceUrl: "https://www.thepaternoster.com/food-drink/", category: "wine", priceGbp: 5.45, drinkLabel: "88kcal" },
  // Shard 3. The Imperial Arms PDF reads its columns out of order, so liqueurs
  // land as coffee, gins as vodka and 0.5% beers as beer, and one £7.40 figure
  // lands under five spirits. The Greyhound page mixes its food menu in.
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "beer", priceGbp: 4, drinkLabel: `Baby guinness` },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "beer", priceGbp: 4.95, drinkLabel: `Impossibrew Lager 0.5% abv` },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "beer", priceGbp: 4.95, drinkLabel: `NuWave Pale Ale 0.5% abv` },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "cocktail", priceGbp: 5, drinkLabel: `Campari` },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "cocktail", priceGbp: 5, drinkLabel: `Dry Martini` },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "coffee", priceGbp: 3.9, drinkLabel: `Tia maria` },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "coffee", priceGbp: 4, drinkLabel: `Pernod` },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "coffee", priceGbp: 4.1, drinkLabel: `Amaretto` },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "coffee", priceGbp: 4.9, drinkLabel: `Cazcabel Coffee` },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "vodka", priceGbp: 3.9, drinkLabel: `Beefeater Pink` },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "vodka", priceGbp: 5.2, drinkLabel: `Malfi` },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "vodka", priceGbp: 6.2, drinkLabel: `Monkey 47` },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "shot", priceGbp: 4.9, drinkLabel: `ams Vintage Port ${String.fromCodePoint(0x2013)} Quantities? Harveys Sherry TEQUILA 25ml 50ml Cazcabel Blanco` },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "wine", priceGbp: 4, drinkLabel: `Tequila rose` },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "gin", priceGbp: 7.4 },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "rum", priceGbp: 7.4 },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "shot", priceGbp: 7.4 },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "vodka", priceGbp: 7.4 },
  { sourceUrl: "https://imperialarmschislehurst.co.uk/wp-content/uploads/2026/03/TP251592-Imperial-Drinks-Menu-Final.pdf", category: "whisky", priceGbp: 7.4 },
  { sourceUrl: "https://www.thegreyhoundhotel.com/food-drink/", category: "alcohol-free", priceGbp: 8 },
  { sourceUrl: "https://www.thegreyhoundhotel.com/food-drink/", category: "coffee", priceGbp: 6, drinkLabel: `Puddings Affogato Roasted arabica coffee (v) 111kcal` },
  { sourceUrl: "https://www.thegreyhoundhotel.com/food-drink/", category: "soft-drink", priceGbp: 4.5, drinkLabel: `While You Wait Mixed Pitted Olives 118Kcal` },
  { sourceUrl: "https://www.thegreyhoundhotel.com/food-drink/", category: "wine", priceGbp: 4.3, drinkLabel: `Corona Cero` },
  { sourceUrl: "https://www.thegreyhoundhotel.com/food-drink/", category: "wine", priceGbp: 5, drinkLabel: `424kcal` },
  { sourceUrl: "https://www.thegreyhoundhotel.com/food-drink/", category: "wine", priceGbp: 8, drinkLabel: `823kcal` },
  { sourceUrl: "https://www.thegreyhoundhotel.com/food-drink/", category: "wine", priceGbp: 9.65, drinkLabel: `Vanilia Vodka, Lime Juice, Pineapple Juice, Passionfruit Puree Shot of prosecco` },
  { sourceUrl: "https://www.thegreyhoundhotel.com/food-drink/", category: "wine", priceGbp: 12.5, drinkLabel: `nate Gin Fizz Plymouth Gin, Elderflower, Pomegranate, Cranberry, Prosecco, Soda` },
  { sourceUrl: "https://www.crownofmitcham.co.uk/menu?menu=menu", category: "alcohol-free", priceGbp: 4.1, drinkLabel: `Heniken` },
  { sourceUrl: "https://www.parkhotelteddington.com/food-drink/", category: "cocktail", priceGbp: 8.7, drinkLabel: `22kcal` },
  { sourceUrl: "https://www.parkhotelteddington.com/food-drink/", category: "coffee", priceGbp: 7, drinkLabel: `Apple & summerberry crumble vanilla ice cream /330Kcal / vg` },
  { sourceUrl: "https://www.parkhotelteddington.com/food-drink/", category: "coffee", priceGbp: 7, drinkLabel: `Dark chocolate mocha mousse, shortbread / 354Kcal / vg` },
  { sourceUrl: "https://www.parkhotelteddington.com/food-drink/", category: "shot", priceGbp: 12, drinkLabel: `Marg Altos Plata Tequila, Burnt Faith Triple Sec, Fever-Tree Mexican Lime Soda` },
  { sourceUrl: "https://www.parkhotelteddington.com/food-drink/", category: "wine", priceGbp: 6.9, drinkLabel: `28kcal` },
  { sourceUrl: "https://www.parkhotelteddington.com/food-drink/", category: "wine", priceGbp: 12.5, drinkLabel: `nate Gin Fizz Plymouth gin, elderflower, pomegranate, cranberry, prosecco, soda` },
  { sourceUrl: "https://www.thedysartpetersham.co.uk/wine-drink/", category: "alcohol-free", priceGbp: 3.5, drinkLabel: `Fever Tree mixers` },
  { sourceUrl: "https://www.thedysartpetersham.co.uk/wine-drink/", category: "cocktail", priceGbp: 12, drinkLabel: `Bodegas Barbadillo, Sanlucar de Barrameda Jerez, Spain 2024 15%abv 100ml glass` },
  { sourceUrl: "https://www.thedysartpetersham.co.uk/wine-drink/", category: "gin", priceGbp: 14.5, drinkLabel: `50 Organic Matcha green tea, Salcolmbe Gin, Fever Tree tonic Classic Caiparinha` },
  { sourceUrl: "https://www.thedysartpetersham.co.uk/wine-drink/", category: "gin", priceGbp: 15.5, drinkLabel: `y Gin, elderflower, lemon juice, Fever Tree soda Matcha Green Tea Gin and Tonic` },
  { sourceUrl: "https://www.thedysartpetersham.co.uk/wine-drink/", category: "whisky", priceGbp: 5.5, drinkLabel: `Brazil, Yellow Bourbon Single` },
  { sourceUrl: "https://www.thedysartpetersham.co.uk/wine-drink/", category: "whisky", priceGbp: 7.5, drinkLabel: `Double` },
  { sourceUrl: "https://www.thedysartpetersham.co.uk/wine-drink/", category: "whisky", priceGbp: 15, drinkLabel: `Sapling Vodka, Triple Sec, cranberry and fresh citrus Whisky, Botivo and Ginger` },
  { sourceUrl: "https://www.thedysartpetersham.co.uk/wine-drink/", category: "whisky", priceGbp: 14.5, drinkLabel: `Walker Red Label whisky, lemon, egg white, Angostura bitters Dysart Chancellor` },
  { sourceUrl: "https://www.thedysartpetersham.co.uk/wine-drink/", category: "wine", priceGbp: 5, drinkLabel: `bv £130.00 2018 Frühburgunder (Pinot Noir Précoce), Bischel, Rheinhessen 13%abv` },
  { sourceUrl: "https://www.thedysartpetersham.co.uk/wine-drink/", category: "wine", priceGbp: 12, drinkLabel: `in 25ml measures unless stated Cognac Maxim Trijol VSOP, Grand Champagne 40%abv` },
  { sourceUrl: "https://www.thedysartpetersham.co.uk/wine-drink/", category: "wine", priceGbp: 6, drinkLabel: `Lemon verbena` },
  { sourceUrl: "https://www.thedysartpetersham.co.uk/wine-drink/", category: "wine", priceGbp: 6, drinkLabel: `Roasted buckwheat` },
  { sourceUrl: "https://www.thedysartpetersham.co.uk/wine-drink/", category: "wine", priceGbp: 7, drinkLabel: `Rose bud tea, Cyprus` },
  { sourceUrl: "https://www.lambsurbiton.co.uk/bar-hire-london", category: "beer", priceGbp: 2 },
  { sourceUrl: "https://www.lambsurbiton.co.uk/bar-hire-london", category: "beer", priceGbp: 5, drinkLabel: "ge Cooling Jackets Remote Cooler 1-6 Barrels Taps Drip Buckets Product Boards \u200b" },
  { sourceUrl: "https://www.thejollycoopers.co.uk/menus/", category: "gin", priceGbp: 6.5, drinkLabel: "Martell" },
  { sourceUrl: "https://foxandduck.co.uk/our-menus/", category: "wine", priceGbp: 7.5, drinkLabel: "125ml \u2026" },
  { sourceUrl: "https://foxandduck.co.uk/our-menus/", category: "wine", priceGbp: 6.5, drinkLabel: "175ml \u2026" },
  { sourceUrl: "https://foxandduck.co.uk/our-menus/", category: "wine", priceGbp: 8.5, drinkLabel: "250ml \u2026" },
  { sourceUrl: "https://foxandduck.co.uk/our-menus/", category: "wine", priceGbp: 9, drinkLabel: "Bottle \u2026" },
  { sourceUrl: "https://www.alexanderpope.co.uk/food-and-drink/", category: "coffee", priceGbp: 6.5, drinkLabel: "Creamed Spinach & Cornish Brie Gratin v / 478 Kcal" },
  { sourceUrl: "https://www.alexanderpope.co.uk/food-and-drink/", category: "coffee", priceGbp: 5, drinkLabel: "PUDDINGS Affogato Double espresso, vanilla ice cream / vg / 80 Kcal" },
  { sourceUrl: "https://www.alexanderpope.co.uk/food-and-drink/", category: "vodka", priceGbp: 11, drinkLabel: "ait Absolut Tabasco Bloody Mary Absolut Tabasco, Pickle House Spiced Tomato Mix" },
  { sourceUrl: "https://www.alexanderpope.co.uk/food-and-drink/", category: "vodka", priceGbp: 3, drinkLabel: "Chocolate, Vanilla, Salted Caramel ice cream or Mango Sorbet 130 Kcal / 74 Kcal" },
  { sourceUrl: "https://www.alexanderpope.co.uk/food-and-drink/", category: "vodka", priceGbp: 6, drinkLabel: "sorbet / 104 Kcal Chocolate, vanilla, salted caramel ice cream / vg / 157 Kcal" },
  { sourceUrl: "https://www.alexanderpope.co.uk/food-and-drink/", category: "wine", priceGbp: 11.5, drinkLabel: "Pomegranate Gin Fizz Gin, Cranberry, Prosecco, Lime, Elderflower & Pomegranate" },
  { sourceUrl: "https://www.alexanderpope.co.uk/food-and-drink/", category: "wine", priceGbp: 12, drinkLabel: "ut Vanilla, Passoa, Lime, Pineapple, Sugar syrup, Passionfruit Puree & Prosecco" },
  { sourceUrl: "https://www.silverfoxmicropub.com/drinks", category: "alcohol-free", priceGbp: 8.5, drinkLabel: "SOUTHERN COMFORT 35% 50ml" },
  { sourceUrl: "https://www.silverfoxmicropub.com/drinks", category: "rum", priceGbp: 4.5, drinkLabel: "BAILEYS 17% 50ml" },
  { sourceUrl: "https://www.silverfoxmicropub.com/drinks", category: "rum", priceGbp: 8.5, drinkLabel: "HONEY JACK DANIELS 40% 50ml" },
  { sourceUrl: "https://www.silverfoxmicropub.com/drinks", category: "soft-drink", priceGbp: 7, drinkLabel: "SILVER TART 18% Disaronno, chambord and cranberry juice" },
  { sourceUrl: "https://www.silverfoxmicropub.com/drinks", category: "whisky", priceGbp: 8.5, drinkLabel: "One For The Road MARTELL BLUE SWIFT COGNAC 40% 50ml" },
  { sourceUrl: "https://www.silverfoxmicropub.com/drinks", category: "wine", priceGbp: 10, drinkLabel: "GRAND MIMOSA 11% Grand marnier, orange juice and prosecco" },
  { sourceUrl: "https://www.silverfoxmicropub.com/drinks", category: "wine", priceGbp: 3, drinkLabel: "Half" },
  { sourceUrl: "https://www.silverfoxmicropub.com/drinks", category: "wine", priceGbp: 8.5, drinkLabel: "KIR ROYALE 12% Chambord and prosecco" },
  { sourceUrl: "https://www.silverfoxmicropub.com/drinks", category: "wine", priceGbp: 4.5, drinkLabel: "SILQ ROSE 15%" },
  { sourceUrl: "https://www.silverfoxmicropub.com/drinks", category: "wine", priceGbp: 4, drinkLabel: "SILVER FOX 23%" },
  { sourceUrl: "https://www.silverfoxmicropub.com/drinks", category: "wine", priceGbp: 7, drinkLabel: "STRAWBERRY BELLINI 11% Strawberry syrup and prosecco" },
  { sourceUrl: "https://www.silverfoxmicropub.com/drinks", category: "wine", priceGbp: 4.5, drinkLabel: "TEQUILA ROSE 15%" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "beer", priceGbp: 3.25, drinkLabel: "1/2 Pint" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "beer", priceGbp: 3.7, drinkLabel: "A Refreshingly Crisp Pilsner, Full of Flavour 1/2 Pint" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "beer", priceGbp: 3.75, drinkLabel: "A wonderful Thirst Quencher 1/2 Pint" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "beer", priceGbp: 3.25, drinkLabel: "Anspach & Hobday Cask Session IPA 3.7% 1/2 Pint" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "beer", priceGbp: 3.9, drinkLabel: "Anspach & Hobday Nitro London Porter 4.4% 1/2 Pint" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "beer", priceGbp: 4.2, drinkLabel: "Citrus Notes, Elegantly Balanced By a Punchy, Refreshing Hoppy Finish 1/2 Pint" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "beer", priceGbp: 4.05, drinkLabel: "Classic German Style Lager, Clean and Crisp 1/2 Pint" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "beer", priceGbp: 3.7, drinkLabel: "Draught Beer & Cider Lore of The Land Lager Pilsner 4.2% 1/2 Pint" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "beer", priceGbp: 3.75, drinkLabel: "ium Dry, Easy Sipping Cider With Crisp Tannic Notes And A Light Finish 1/2 Pint" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "beer", priceGbp: 4.05, drinkLabel: "Paulaner Lager Helles 4.9% 1/2 Pint" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "beer", priceGbp: 3.75, drinkLabel: "Pulpt Flare Cider 4.6% 1/2 Pint" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "beer", priceGbp: 4.2, drinkLabel: "Sierra Nevada IPA 4.2% 1/2 Pint" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "beer", priceGbp: 9.5, drinkLabel: "Jukes No.6 Sparkling Red" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "coffee", priceGbp: 3.9, drinkLabel: "hfeel Balanced Perfectly Wth Subtle Roasted Coffee and Chocolate Notes 1/2 Pint" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "soft-drink", priceGbp: 3.75, drinkLabel: "Stiegl Grapefruit Radler 2% 1/2 Pint" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "gin", priceGbp: 16.5, drinkLabel: "Fever & Fauna" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "gin", priceGbp: 16, drinkLabel: "Fitzrovia Gardens (Signature) 50ml" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "whisky", priceGbp: 16, drinkLabel: "Jim Beam Bourbon, Ardbeg 10yo, Amaretto, Maraschino Cherry" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "whisky", priceGbp: 20, drinkLabel: "Rosemaund 10 Year Single Malt, Angostura Bitters, Orange Bitters, Sugar" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "whisky", priceGbp: 16, drinkLabel: "Smoking Barrel" },
  { sourceUrl: "https://loreoftheland.com/menu/drinks-menu/", category: "wine", priceGbp: 9.5, drinkLabel: "Organic Apple Cider Vinegar Based 0% Wine" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "alcohol-free", priceGbp: 4.95, drinkLabel: "Corona" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "alcohol-free", priceGbp: 4.95, drinkLabel: "Corona {4.6% ABV}" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "alcohol-free", priceGbp: 4.95, drinkLabel: "Desperado" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "alcohol-free", priceGbp: 4.95, drinkLabel: "Desperado {5.9% ABV}" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "beer", priceGbp: 4.5 },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "beer", priceGbp: 4.95, drinkLabel: "Budweiser" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "beer", priceGbp: 4.95, drinkLabel: "Budweiser {5.0% ABV}" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "beer", priceGbp: 4.95, drinkLabel: "Peroni" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "beer", priceGbp: 4.95, drinkLabel: "Peroni {5.1% ABV}" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "beer", priceGbp: 5, drinkLabel: "Fresh Passion Fruit" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "beer", priceGbp: 3.5, drinkLabel: "Guava" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "beer", priceGbp: 3.5, drinkLabel: "Lychee" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "beer", priceGbp: 5.25, drinkLabel: "Mixed Fruit/ Strawberry Lime" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "beer", priceGbp: 8.95, drinkLabel: `V5 Special Shakes ${String.fromCodePoint(0x2014)} Vanilla/Strawberry/Chocolate/Oreo` },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "rum", priceGbp: 11, drinkLabel: "\u00a3 140.00 Ciroc" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "vodka", priceGbp: 13.99, drinkLabel: "Aperol Voyage" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "vodka", priceGbp: 13.99, drinkLabel: "French 77" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "wine", priceGbp: 15, drinkLabel: "\u00a3 100.00 Patron Silver" },
  { sourceUrl: "https://venue5.com/drinks-menu/", category: "wine", priceGbp: 10, drinkLabel: "\u00a3 120.00 Tequila Rose" },
  { sourceUrl: "https://venue5.com/banquet-hall-menu/", category: "soft-drink", priceGbp: 2.75, drinkLabel: "Diet Coke" },
  { sourceUrl: "https://venue5.com/banquet-hall-menu/", category: "soft-drink", priceGbp: 2.75, drinkLabel: "Orange Juice" },
  { sourceUrl: "https://venue5.com/banquet-hall-menu/", category: "soft-drink", priceGbp: 3.25, drinkLabel: "Pi\u00f1a Colada {Alcoholic}" },
  { sourceUrl: "https://venue5.com/banquet-hall-menu/", category: "soft-drink", priceGbp: 2.75, drinkLabel: `Soft Drinks Package ${String.fromCodePoint(0x2014)} Non-Veg Non-Veg Coke` },
  { sourceUrl: "https://venue5.com/banquet-hall-menu/", category: "soft-drink", priceGbp: 2.75, drinkLabel: "Water" },
  { sourceUrl: "https://www.northwestwardho.co.uk/menu", category: "beer", priceGbp: 2.1, drinkLabel: "1/3" },
  // Whole-pound figures from readings that cut a printed "£X.Y" to £X. The
  // live menu prints each only with pence, or no longer prints it at all.
  { sourceUrl: "https://blacklionkilburn.co.uk/drink-menu/", category: "rum", priceGbp: 3 },
  { sourceUrl: "https://blacklionkilburn.co.uk/drink-menu/", category: "whisky", priceGbp: 3, drinkLabel: "KENTUCKY STRAIGHT BOURBON BUSHMILL’S BLACK BUSH" },
  { sourceUrl: "https://www.theprincealfred.com/food-drinks?menu=spritz", category: "cocktail", priceGbp: 9, drinkLabel: "t Blue Vodka, Montzi Passionfruit & Yuzu, Prosecco, Lemonade Amalfi Spritz (AF)" },
  { sourceUrl: "https://www.thedukeofwellingtonpub.com/food-and-drinks?menu=spritz", category: "cocktail", priceGbp: 8 },
  { sourceUrl: "https://www.thedukeofwellingtonpub.com/food-and-drinks?menu=spritz", category: "cocktail", priceGbp: 9, drinkLabel: "t Blue Vodka, Montzi Passionfruit & Yuzu, Prosecco, Lemonade Amalfi Spritz 0.0%" },
  { sourceUrl: "https://www.thedukeofwellingtonpub.com/food-and-drinks?menu=spritz", category: "wine", priceGbp: 8, drinkLabel: "Plymouth Gin, Elderflower, Prosecco, Soda Berry Hugo 0.0%" },
  { sourceUrl: "https://www.cockandbottlew11.com/food-drink?menu=spritz-menu", category: "cocktail", priceGbp: 9, drinkLabel: "é, Burnt Faith Peach Liqueur, Fever-Tree Mediterannean Tonic Amalfi Spritz 0.0%" },
  { sourceUrl: "https://www.cockandbottlew11.com/food-drink?menu=spritz-menu", category: "vodka", priceGbp: 11, drinkLabel: "erry & Hibiscus Vodka, Beesou Honey, Fever-Tree Blood Orange Soda White Sangria" },
  { sourceUrl: "https://www.artichokeonthegreen.co.uk/drinks", category: "coffee", priceGbp: 3 },
  { sourceUrl: "https://www.artichokeonthegreen.co.uk/drinks", category: "wine", priceGbp: 3 },
  { sourceUrl: "https://www.thefeathers.co.uk/drinks", category: "coffee", priceGbp: 3 },
  { sourceUrl: "https://www.thefeathers.co.uk/drinks", category: "wine", priceGbp: 3 },
  // City-map pages re-read on 2026-11-13 for the city sweep. The 2026-09-04
  // keyless read filed these figures under the wrong drink. The page states
  // each figure only for what the comment names.
  // A food add-on (+Bacon, +Cajun Pulled Chicken), not a beer.
  { sourceUrl: "https://www.eagleandball.co.uk/menus/", category: "beer", priceGbp: 2.5 },
  // The draught list prints no price. These are cocktails, spritzes and a 125ml wine.
  { sourceUrl: "https://www.maboyles.co.uk/s/DRINKS-MENU-WINTER-2025.pdf", category: "beer", priceGbp: 9 },
  { sourceUrl: "https://www.maboyles.co.uk/s/DRINKS-MENU-WINTER-2025.pdf", category: "cocktail", priceGbp: 5.3 },
  { sourceUrl: "https://www.maboyles.co.uk/s/DRINKS-MENU-WINTER-2025.pdf", category: "gin", priceGbp: 9 },
  { sourceUrl: "https://www.maboyles.co.uk/s/DRINKS-MENU-WINTER-2025.pdf", category: "rum", priceGbp: 9 },
  { sourceUrl: "https://www.maboyles.co.uk/s/DRINKS-MENU-WINTER-2025.pdf", category: "vodka", priceGbp: 8.5 },
  { sourceUrl: "https://www.maboyles.co.uk/s/DRINKS-MENU-WINTER-2025.pdf", category: "whisky", priceGbp: 8.5 },
  { sourceUrl: "https://www.shenanigansliverpool.co.uk/menu", category: "soft-drink", priceGbp: 4, drinkLabel: "th a hash brown & your choice of coffee/soft drink Ubh ar tó sta (Egg on toast)" },
  { sourceUrl: "https://www.shenanigansliverpool.co.uk/menu", category: "wine", priceGbp: 4, drinkLabel: "Smirnoff Ice 4%" },
  { sourceUrl: "https://www.shenanigansliverpool.co.uk/menu", category: "vodka", priceGbp: 4, drinkLabel: "WKD Blue 3.4%" },
  // An Optic Americano is a vermouth cocktail, not a coffee.
  { sourceUrl: "https://thegateglasgow.com", category: "coffee", priceGbp: 7 },
  // £4.40 is a bottle of Sol or Budweiser, and £4.30 is a bourbon or a liqueur.
  { sourceUrl: "https://thegriffinglasgow.co.uk/s/Griffin-drinks-list-Nov2551.pdf", category: "beer", priceGbp: 4.4 },
  { sourceUrl: "https://thegriffinglasgow.co.uk/s/Griffin-drinks-list-Nov2551.pdf", category: "gin", priceGbp: 4.3 },
  // A cocktail and a shot the 2026-09 reads filed as beer.
  { sourceUrl: "https://www.thebullsheadhotel.co.uk/food-drink/", category: "beer", priceGbp: 12, drinkLabel: "0 Negroni Beefeater gin, Campari, Martini Rosso, Angostura bitters, brown sugar" },
  { sourceUrl: "http://the-bellinn.com/drinkmenu.html", category: "beer", priceGbp: 2.2, drinkLabel: "(red bull + J\u00e4germeister) Baby Guinness" },
  { sourceUrl: "https://www.thetalbotbrockley.co.uk/s/Drinks-Menu.pdf", observedAt: "2026-09-21T18:28:49.904Z", category: "beer", priceGbp: 2.9 },
  { sourceUrl: "https://www.the-chequers-ettington.co.uk/s/Drinks-Menu.pdf", observedAt: "2026-09-04T17:32:27.524Z", category: "beer", priceGbp: 2.35 },
  { sourceUrl: "http://www.theoldinnskye.co.uk/assets/drink-and-food-menu-2020.pdf", observedAt: "2026-09-04T17:48:11.446Z", category: "beer", priceGbp: 2.1 },
  { sourceUrl: "https://redlionpub.co.uk/images/menu/WEB_ORL-Drinks-Menu_Final.pdf", observedAt: "2026-09-04T17:31:11.607Z", category: "beer", priceGbp: 3.15 },
  { sourceUrl: "https://thestonehengeinn.co.uk/wp-content/uploads/2025/01/Drink_Menu_Update_REV-01.pdf", observedAt: "2026-09-04T17:18:54.431Z", category: "beer", priceGbp: 2.5 },
  { sourceUrl: "https://thetallyhopub.co.uk/wp-content/uploads/2025/01/TALLY-HO-Drinks-compressed.pdf", observedAt: "2026-09-21T18:59:58.124Z", category: "beer", priceGbp: 3.5 },
  { sourceUrl: "https://townoframsgate.pub/wp-content/uploads/2026/06/Drinks-and-wine-TOR-0526.pdf", observedAt: "2026-09-21T18:38:08.195Z", category: "beer", priceGbp: 3.05 },
  { sourceUrl: "https://stonemasonsarms.co.uk/wp-content/uploads/2026/05/Stonemasons-Drinks-Menu-April-2026.pdf", observedAt: "2026-09-21T18:35:05.223Z", category: "beer", priceGbp: 3.5 },
  { sourceUrl: "https://www.thehandinhandwimbledon.co.uk/food-drink/", observedAt: "2026-09-21T18:22:05.247Z", category: "beer", priceGbp: 2.95 },
  { sourceUrl: "https://www.thescolthead.co.uk/scolt-head/wp-content/uploads/2022/10/TheScoltHead_WineDrinks_0525_mb_02.pdf", observedAt: "2026-09-21T18:52:44.067Z", category: "beer", priceGbp: 2 },
  { sourceUrl: "https://queenofcups.co.uk/wordpress2/wp-content/uploads/2026/04/Drinks-march-2026-2.pdf", observedAt: "2026-09-04T17:18:35.826Z", category: "beer", priceGbp: 2 },
  { sourceUrl: "https://enidstreettavern.com/taplist", observedAt: "2026-10-18T20:49:30.822Z", category: "beer", priceGbp: 2 },
  { sourceUrl: "https://thedukeofnorthumberland.co.uk/wp-content/uploads/2025/03/The-Duke-Price-List-April-2025.pdf", observedAt: "2026-09-04T17:44:54.586Z", category: "beer", priceGbp: 2.4 },
  { sourceUrl: "https://bullhousebrewco.com/collections/beer", observedAt: "2026-09-04T14:12:54.961Z", category: "beer", priceGbp: 3 },
  { sourceUrl: "https://www.talkingtides.com/beer-shop/", observedAt: "2026-09-04T14:12:45.792Z", category: "beer", priceGbp: 3 },
  { sourceUrl: "https://georgeanddragonacton.co.uk/drinks-menu", observedAt: "2026-09-21T18:39:30.829Z", category: "beer", priceGbp: 3.5 },
  { sourceUrl: "https://thebrownswood.co.uk/drinks-menu/", observedAt: "2026-09-21T18:56:51.214Z", category: "beer", priceGbp: 2.6, drinkLabel: "~ 1/2 pint Tonic, Slim Tonic, Ginger Ale / Beer" },
  { sourceUrl: "https://thebrownswood.co.uk/drinks-menu/", observedAt: "2026-09-21T18:56:51.214Z", category: "coffee", priceGbp: 4.3, drinkLabel: "Liquors Amaretto Lazzaroni" },
  { sourceUrl: "https://thebrownswood.co.uk/drinks-menu/", observedAt: "2026-09-21T18:56:51.214Z", category: "rum", priceGbp: 8, drinkLabel: "Paloma" },
  { sourceUrl: "https://thebrownswood.co.uk/drinks-menu/", observedAt: "2026-09-21T18:56:51.214Z", category: "vodka", priceGbp: 4, drinkLabel: "Virgin Bloody Mary AF" },
  { sourceUrl: "https://www.maltandhopslondon.co.uk/menu/drinks/", observedAt: "2026-09-21T19:00:26.050Z", category: "coffee", priceGbp: 1.5, drinkLabel: "Highland Spring Water Sparkling" },
  { sourceUrl: "https://thegallimaufry.co.uk/food-drink/", observedAt: "2026-09-04T13:40:39.833Z", category: "wine", priceGbp: 3, servingSize: "330ml", drinkLabel: "Ting Grapefruit Soda" },
  { sourceUrl: "http://roseandcrownn16.co.uk/sunday-menu/", observedAt: "2026-09-21T18:56:24.089Z", category: "wine", priceGbp: 5, drinkLabel: "Virgin Mary" },
  { sourceUrl: "https://www.almawandsworth.com/food-drink/", observedAt: "2026-09-21T18:27:10.841Z", category: "coffee", priceGbp: 6, drinkLabel: "Affogato (vg) Vanilla ice cream, shot of hot espresso" },
  { sourceUrl: "https://www.almawandsworth.com/food-drink/", observedAt: "2026-09-21T18:27:10.841Z", category: "shot", priceGbp: 9, drinkLabel: "olate & salted caramel ice cream, toasted hazelnuts, chocolate sauce / 441 Kcal" },
  { sourceUrl: "https://jollycoopers.co.uk/menu", observedAt: "2026-11-22T18:03:53.079Z", category: "other", drinkLabel: "Baileys", servingSize: "25ml", priceGbp: 4.5 },
  { sourceUrl: "https://jollycoopers.co.uk/menu", observedAt: "2026-11-22T18:03:53.079Z", category: "other", drinkLabel: "Baileys", servingSize: "50ml", priceGbp: 9 },
  { sourceUrl: "https://www.thealbionpub.com/uploads/drink.pdf?v=1772220206", observedAt: "2026-12-02T20:05:37.035Z", category: "soft-drink", priceGbp: 1.9, drinkLabel: "DRAFT COKE MIXER" },
  { sourceUrl: "https://www.thealbionpub.com/uploads/drink.pdf?v=1772220206", observedAt: "2026-12-02T20:05:37.035Z", category: "soft-drink", priceGbp: 1.9, drinkLabel: "COKE ZERO MIXER" },
  { sourceUrl: "https://www.thealbionpub.com/uploads/drink.pdf?v=1772220206", observedAt: "2026-12-02T20:05:37.035Z", category: "soft-drink", priceGbp: 1.9, drinkLabel: "LEMONADE MIXER" },
  { sourceUrl: "https://www.thealbionpub.com/uploads/drink.pdf?v=1772220206", observedAt: "2026-12-02T20:05:37.035Z", category: "soft-drink", priceGbp: 1.9, drinkLabel: "SODA WATER MIXER" },
  { sourceUrl: "https://www.thealbionpub.com/uploads/drink.pdf?v=1772220206", observedAt: "2026-09-21T18:35:11.734Z", category: "soft-drink", priceGbp: 1.9 },
  { sourceUrl: "https://www.thealbionpub.com/uploads/drink.pdf?v=1772220206", observedAt: "2026-09-21T18:35:11.734Z", category: "beer", priceGbp: 6 },
  { sourceUrl: "https://www.thealbionpub.com/uploads/drink.pdf?v=1772220206", observedAt: "2026-09-21T18:35:11.734Z", category: "gin", priceGbp: 3.5 },
  { sourceUrl: "https://www.thealbionpub.com/uploads/drink.pdf?v=1772220206", observedAt: "2026-09-21T18:35:11.734Z", category: "wine", priceGbp: 6 },
  { sourceUrl: "https://www.therebelinn.com/drinks", observedAt: "2026-09-21T18:23:05.326Z", category: "beer", priceGbp: 3.75 },
  { sourceUrl: "https://www.therebelinn.com/drinks", observedAt: "2026-09-21T18:23:05.326Z", category: "wine", priceGbp: 3.75, drinkLabel: "Buckfast Buckfast Tonic Wine" },
  // Later reads list each of these drinks by name alone.
  { sourceUrl: "https://www.smallbeern8.co.uk/drinks", observedAt: "2026-09-04T13:47:21.747Z", category: "gin", priceGbp: 10, drinkLabel: "Mai Tai White Rum, Dark Rum, Cointreau, Almond, Lime" },
  { sourceUrl: "https://www.smallbeern8.co.uk/drinks", observedAt: "2026-09-04T13:47:21.747Z", category: "vodka", priceGbp: 10, drinkLabel: "Clover Club Sacred Gin, Lemon, Dry Vermouth Raspberry Syrup, Egg White \u200b" },
  { sourceUrl: "https://www.theguardhousewoolwich.co.uk/food-and-drink/", observedAt: "2026-10-17T12:29:05.127Z", category: "soft-drink", priceGbp: 4.2, drinkLabel: "Raspberry & Rose Fever-Tree Raspberry & Rose Lemonade" },
  { sourceUrl: "https://www.theguardhousewoolwich.co.uk/food-and-drink/", observedAt: "2026-10-17T12:29:05.127Z", category: "soft-drink", priceGbp: 4.2, drinkLabel: "Sicilian lemon Fever-Tree Sicilian Lemonade" },
  { sourceUrl: "https://www.theguardhousewoolwich.co.uk/food-and-drink/", observedAt: "2026-10-17T12:29:05.127Z", category: "soft-drink", priceGbp: 4.7, drinkLabel: "TRIP Elderflower Mint Magnesium, Lion's Mane, Lemon Balm 22kcal" },
  // The 2026-12-02 read of the same menu no longer lists these drinks.
  { sourceUrl: "https://www.greeneking.co.uk/pubs/greater-london/rutland-arms/menu", observedAt: "2026-11-30T23:54:21.272Z", category: "wine", priceGbp: 47.5, servingSize: "bottle", drinkLabel: "La Ruchette Doree Cotes du Rhone" },
  { sourceUrl: "https://www.greeneking.co.uk/pubs/greater-london/lamb-and-flag/menu", observedAt: "2026-12-01T00:00:24.369Z", category: "wine", priceGbp: 31, servingSize: "bottle", drinkLabel: "Picpoul de Pinet, Mirou, France" },
  // Menu text with no drink in it: a separator, a shop button, a price range,
  // a bare strength, a heading, a place and the pub's own banner.
  { sourceUrl: "https://www.maltandhopslondon.co.uk/menu/drinks/", category: "beer", priceGbp: 4.5, drinkLabel: "/" },
  { sourceUrl: "https://thegoldenark.co.uk/collections/beers", category: "beer", priceGbp: 4.29, drinkLabel: "Now" },
  { sourceUrl: "https://tringbrewery.co.uk/product-category/cask-beers/", category: "beer", priceGbp: 5.35, drinkLabel: "\u00a3 163.85 Price range:" },
  { sourceUrl: "https://thecottonmillpub.com", category: "beer", priceGbp: 5.5, drinkLabel: "3.4%" },
  { sourceUrl: "https://thecottonmillpub.com", category: "beer", priceGbp: 6.4, drinkLabel: "4.6%" },
  { sourceUrl: "https://thecottonmillpub.com", category: "beer", priceGbp: 6.2, drinkLabel: "4%" },
  { sourceUrl: "https://thecottonmillpub.com", category: "beer", priceGbp: 6.2, drinkLabel: "5%" },
  { sourceUrl: "https://www.thebluemonklondon.com/bar", category: "beer", priceGbp: 5.9, drinkLabel: "Drinks Menu Beer" },
  { sourceUrl: "https://alfordarms.co.uk/drinks-welcome-to-the-alford-arms-frithsden/", category: "beer", priceGbp: 5, drinkLabel: "Copenhagen , Denmark" },
  { sourceUrl: "https://moyletts.co.uk", category: "beer", priceGbp: 5.8, drinkLabel: "E5 8EE MOYLETT'S \u2618 LOWER CLAPTON \u2618" },
  { sourceUrl: "https://moyletts.co.uk", category: "beer", priceGbp: 5.8, drinkLabel: "FRIENDLY \u2618 OPEN 7 DAYS A WEEK \u2618 \u2193 SEE WHAT'S ON \u2193 \u2618 MOYLETT'S \u2618 LOWER CLAPTON \u2618" },
  { sourceUrl: "https://moyletts.co.uk/blog/moyletts-spotlight-2-matt-leppier-our-in-house-kitchen", category: "beer", priceGbp: 5.8, drinkLabel: "Moylett's Blog MOYLETT'S \u2618 LOWER CLAPTON \u2618" },
  // An online shop's can price, under a label that runs two products together.
  { sourceUrl: "https://radbeer.com/collections/beer", category: "beer", priceGbp: 2.95, drinkLabel: "opian Golden Thread Salopian Golden Thread Loading image: Utopian Premium Lager" },
  // The Running Horse's current drinks menu lists this spritz at £8.
  { sourceUrl: "https://www.runninghorseinn.co.uk/our-menus", observedAt: "2026-09-04T13:33:54.861Z", category: "cocktail", priceGbp: 7, drinkLabel: "Martini Rosso Spritz" },
  // The 2026-11-22 read lists Young's Original by name alone at the same price.
  { sourceUrl: "https://www.windmillclapham.co.uk/food-drink/", observedAt: "2026-09-21T18:26:42.094Z", category: "beer", priceGbp: 6.35, drinkLabel: "Draught Cask Ales, Beers & Cider Young's Original" },
];

/**
 * A leading decimal fragment can come from a legacy price split that also
 * misassigns the drink. Preserve the ledger evidence rather than infer a price
 * or drink from the fragment.
 */
const TRUNCATED_PRICE_LABEL = /^\.\d/;

// A menu separator or the strength before a price pair ("13% (£6/£25)")
// can survive the old reader without the name of the drink.
const MENU_FRAGMENT = /^(?:[/¬]|\d{1,2}(?:\.\d+)?%\s*\()$/u;

function isSupersededGodetWine(row: UkPriceBundleRow): boolean {
  // Godet's 15 December list replaces all eight unmeasured October wines
  // with named glasses. The old labels include fragments of the navigation.
  return row.lane === "site-harvest" && row.standing === "listed" && row.category === "wine" &&
    row.venueId === "venue-uk-w197691952" && !row.servingSize &&
    row.sourceUrl === "https://godetlondon.com/wine/" && row.observedAt === "2026-10-19T15:09:51.397Z";
}

// Every row of the bundle is checked, so the list is read by source, not end to end.
const quarantineBySource = new Map<string | null, (typeof CATEGORY_QUARANTINE)[number][]>();
for (const item of CATEGORY_QUARANTINE) {
  const held = quarantineBySource.get(item.sourceUrl);
  if (held) held.push(item);
  else quarantineBySource.set(item.sourceUrl, [item]);
}

export function isCategoryQuarantined(row: UkPriceBundleRow): boolean {
  if (isSupersededGodetWine(row)) return true;
  // Page 6 of The Salisbury's DRINKS-MENU-FULL-1205.pdf lists these two
  // figures for Guinness 0.0% and Nirvana Pils 0.5%. Keep the original
  // listings for review. A later report at the same price remains eligible.
  if (row.lane === "listing-site" && row.standing === "listed" && row.category === "beer" &&
      row.venueId === "venue-19svw63" && row.servingSize === "Pint" &&
      row.sourceUrl === "https://pubwatchuk.co.uk/london/venue/london--the-salisbury--w223934463") {
    return (row.observedAt === "2026-11-02" && row.drinkLabel === "Guinness" && row.priceGbp === 6.1) ||
      (row.observedAt === "2026-08-05" && row.drinkLabel === "Lager" && row.priceGbp === 5.95);
  }
  if (row.lane === "site-harvest" && row.category === "beer" && !row.drinkLabel && !row.servingSize &&
      row.priceGbp === UNNAMED_BEER_LINES.get(`${row.sourceUrl} ${row.observedAt}`)) {
    return true;
  }
  return row.lane === "site-harvest" && row.standing === "listed" &&
    (isNonDrinkBundleRow(row) || (row.category === "beer" && isCocktailRecipe(row.drinkLabel)) || (row.category === "cocktail" && /^0(?:\.0+)?\s*%\s/.test(row.drinkLabel ?? "")) ||
    TRUNCATED_PRICE_LABEL.test(row.drinkLabel ?? "") || MENU_FRAGMENT.test(row.drinkLabel ?? "") ||
    isExcludedOperatorReading(row) ||
    (quarantineBySource.get(row.sourceUrl) ?? []).some((item) =>
      item.category === row.category &&
      item.priceGbp === row.priceGbp && item.drinkLabel === row.drinkLabel &&
      (item.observedAt === undefined || (item.observedAt === row.observedAt && row.servingSize === item.servingSize)),
    ));
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isFinitePrice(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isUkPriceBundleLane(value: unknown): value is UkPriceBundleLane {
  return typeof value === "string" && (UK_PRICE_BUNDLE_LANES as readonly string[]).includes(value);
}

/**
 * An estimate owes its basis and sample, and only an estimate may carry an
 * operator count, because only a modelled figure rests on operators.
 */
function hasValidEstimateArgument(row: Record<string, unknown>): boolean {
  if (row.standing === "estimate") {
    if (!isNonEmptyString(row.basis)) return false;
    if (!Number.isInteger(row.sampleSize) || (row.sampleSize as number) <= 0) return false;
  }
  if (row.operatorCount === undefined) return true;
  return row.standing === "estimate" && Number.isInteger(row.operatorCount) && (row.operatorCount as number) > 0;
}

function hasValidMenuRestriction(row: Record<string, unknown>, source?: PriceSource): boolean {
  if (typeof row.venueId === "string" && row.venueId.startsWith("venue-osm-")) return validRestaurantListing(row, source?.publisher);
  if (row.restaurantSection !== undefined || row.restaurantTerms !== undefined) return false;
  if (source?.archive && (source.url !== source.archive.url || row.observedAt !== source.archive.observedAt)) return false;
  const clubPrice = reviewedBaseClub(row.venueId) || isClubMenuSource(row.sourceUrl);
  const restrictedVenue = menuOnlyVenue(row);
  if (row.menuOnly === undefined) return !clubPrice && !restrictedVenue;
  if (row.menuOnly !== true || row.standing !== "listed" ||
      !isNonEmptyString(row.drinkLabel) || !isNonEmptyString(row.observedAt) || !Number.isFinite(Date.parse(row.observedAt))) return false;
  if (restrictedVenue) {
    if (row.venueId !== restrictedVenue || row.lane !== "site-harvest") return false;
    if (!source || row.publisher !== source.publisher) return false;
    if (row.priceColumn !== undefined) return hasValidPriceColumn(row) &&
      hasRestrictedMenuColumn(restrictedVenue, source.url, row.category, row.priceColumn, row.drinkLabel, row.priceGbp);
    return isOperatorMenuOnlyServing(row.category, row.servingSize) ||
      hasRestrictedMenuMeasure(restrictedVenue, source.url, row.category, row.servingSize, row.drinkLabel);
  }
  if (clubPrice) return isClubMenuPrice(row);
  // Keep unlabelled columns in print order and out of measured comparisons.
  if (row.lane === "site-harvest") {
    if (!isNonEmptyString(row.publisher)) return false;
    return row.priceColumn !== undefined ? hasValidPriceColumn(row) :
      isOperatorMenuOnlyServing(row.category, row.servingSize) || reviewedIrishWineMeasure(row) || reviewedIrishTapMeasure(row);
  }
  return row.lane === "listing-site" && hasValidDirectoryRestriction(row);
}

function hasValidPriceColumn(row: Record<string, unknown>): boolean {
  if (row.priceColumn === undefined) return true;
  return row.standing === "listed" && row.servingSize === "unknown" &&
    Number.isSafeInteger(row.priceColumn) && (row.priceColumn as number) >= 1;
}

/** A citable row needs a day. A listed price also needs a source URL. */
export function isValidUkPriceBundleRow(value: unknown): value is UkPriceBundleRow {
  if (!isHeldUkPriceBundleRow(value)) return false;
  const observedAt = (value as Record<string, unknown>).observedAt;
  return isNonEmptyString(observedAt) && Number.isFinite(Date.parse(observedAt));
}

type PriceSource = { url: string; publisher: string; archive: ReturnType<typeof archivedMenuDocument> };
type SourceCache = { last?: PriceSource };

// Only the document is reusable. Two prices can have different readings.
function priceSource(source: unknown, previous?: PriceSource): PriceSource | undefined {
  if (!isNonEmptyString(source)) return;
  if (source === previous?.url) return previous;
  try {
    const url = new URL(source);
    if (url.protocol !== "https:" && url.protocol !== "http:") return;
    return { url: source, publisher: url.hostname.replace(/^www\./, ""), archive: archivedMenuDocument(url) };
  } catch { return; }
}

/** A row we can show. Its date only orders it, so a missing or bad date never drops it. */
function isHeldUkPriceBundleRow(value: unknown, cache?: SourceCache): value is UkPriceBundleRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  if (!isNonEmptyString(row.venueId) || !isNonEmptyString(row.category)) return false;
  if (!isFinitePrice(row.priceGbp) || !isUkPriceBundleLane(row.lane)) return false;
  const source = priceSource(row.sourceUrl, cache?.last);
  if (row.standing === "listed" && (!source || source.url !== row.sourceUrl)) return false;
  if (cache) cache.last = row.standing === "listed" ? source : undefined;
  if (!hasValidEstimateArgument(row) || !hasValidOperatorDetails(row, source)) return false;
  if (row.drinkLabel !== undefined) {
    if (typeof row.drinkLabel !== "string" || row.drinkLabel.length === 0) return false;
    if (row.drinkLabel.length > bundleLabelLimit(row)) return false;
  }
  if (row.servingSize !== undefined) {
    if (typeof row.servingSize !== "string" || row.servingSize.trim() !== row.servingSize ||
        row.servingSize.length === 0 || row.servingSize.length > 40 ||
        /\p{Cc}/u.test(row.servingSize)) return false;
    if (row.standing !== "listed") return false;
  }
  if (row.drinkSubtype !== undefined) {
    if (!isValidBundleDrinkSubtypeForRow(row.category, row.drinkSubtype)) return false;
    if (typeof row.drinkLabel !== "string" || !row.drinkLabel.trim()) return false;
  }
  if (!hasValidMenuRestriction(row, source) || !hasValidPriceColumn(row)) return false;
  if (!hasValidLondonBasePlace(row)) return false;
  return row.standing === "confirmed" || row.standing === "listed" || row.standing === "estimate";
}

const LONDON_BOUNDS = { minLat: 51.25, maxLat: 51.75, minLng: -0.55, maxLng: 0.35 } as const;

function hasValidLondonBasePlace(row: Record<string, unknown>): boolean {
  const { lat, lng, londonBorough } = row;
  if (lat === undefined && lng === undefined && londonBorough === undefined) return true;
  if (typeof lat !== "number" || typeof lng !== "number") return false;
  if (!isNonEmptyString(londonBorough)) return false;
  if (lat < LONDON_BOUNDS.minLat || lat > LONDON_BOUNDS.maxLat) return false;
  if (lng < LONDON_BOUNDS.minLng || lng > LONDON_BOUNDS.maxLng) return false;
  return (
    row.standing === "listed" &&
    typeof row.venueId === "string" &&
    row.venueId.startsWith("venue-uk-") &&
    row.drinkSubtype !== undefined
  );
}

/** Compare ledger and region rows with null estimate placeholders omitted only for listed prices. */
export function ukPriceBundleStorageRow(row: UkPriceBundleRow) {
  if (row.standing !== "listed") return row;
  const { basis, sampleSize, ...rest } = row;
  return {
    ...rest,
    ...(basis === null ? {} : { basis }),
    ...(sampleSize === null ? {} : { sampleSize }),
  };
}

function normalizeAndCheckRow(row: unknown, cache: SourceCache): row is UkPriceBundleRow {
  if (isHeldUkPriceBundleRow(row, cache)) {
    if (typeof row.observedAt !== "string") row.observedAt = "";
    if (row.standing === "listed") {
      row.basis ??= null;
      row.sampleSize ??= null;
    }
    if (!isCategoryQuarantined(row)) return true;
  }
  cache.last = undefined;
  return false;
}

export function createUkPriceBundleRowParser() {
  const cache: SourceCache = {};
  return (value: unknown): UkPriceBundleRow | null => {
    const row = value && typeof value === "object" ? { ...value } : null;
    return normalizeAndCheckRow(row, cache) ? row : null;
  };
}

export function parseUkPriceBundleRows(raw: unknown): UkPriceBundleRow[] {
  if (Array.isArray(raw)) {
    const parseRow = createUkPriceBundleRowParser();
    return raw.flatMap((row) => parseRow(row) ?? []);
  }
  if (!raw || typeof raw !== "object" || !("version" in raw)) return [];
  // Packed rows are already fresh objects. Only legacy arrays need a private copy before normalisation.
  const cache: SourceCache = {};
  return expandUkPriceBundleRows(raw).filter((row): row is UkPriceBundleRow => normalizeAndCheckRow(row, cache));
}

export function isAuthoritativeBundleRow(row: UkPriceBundleRow): boolean {
  return !row.menuOnly && standingCarriesAuthority(row.standing) && !isCategoryQuarantined(row);
}

/**
 * The rows a surface may treat as a FACT about tonight's price. Everything the
 * standing vocabulary says carries authority, and nothing else, which is how an
 * estimate is kept out of pin colour and the Index without every caller having
 * to remember the rule.
 */
export function authoritativeBundleRows(rows: readonly UkPriceBundleRow[]): UkPriceBundleRow[] {
  return rows.filter(isAuthoritativeBundleRow);
}

/** The menu may display a restricted listing with its own size and source.
 * Keep the standing and quarantine checks without promoting it to comparison data. */
export function isListedMenuRow(row: UkPriceBundleRow): boolean {
  if (row.guestAleVenueId !== undefined) return false;
  if (!row.menuOnly) return standingCarriesAuthority(row.standing) && strongestBundleRow([row]).standing === "listed";
  if (!isValidUkPriceBundleRow(row) || isCategoryQuarantined(row) || !row.sourceUrl) return false;
  return priceStandingFor({ listed: {
    priceGbp: row.priceGbp, sourceUrl: row.sourceUrl, observedAt: row.observedAt,
  } }).standing === "listed";
}

/**
 * The strongest row the bundle holds for one pub and one drink, decided by the
 * ONE decider. A harvested listing beats a modelled estimate for the same pub
 * and drink because `priceStandingFor` says so, not because this function
 * re-decides it.
 */
export function strongestBundleRow(rows: readonly UkPriceBundleRow[]): PriceStandingDecision {
  return priceStandingFor(bundlePriceInputs(rows, Date.now()));
}

/**
 * The two inputs `priceStandingFor` takes, over rows already narrowed to one
 * pub and one kind of drink.
 *
 * WITHIN ONE STANDING: the cheapest drink of the freshest reading. Each drink
 * keeps the one price `bundleRowSupersedes` would keep for it, so the read side
 * never quotes a figure the builder itself superseded. The two standings are
 * gathered apart because choosing BETWEEN them is the one decider's job.
 */
function bundlePriceInputs(rows: readonly UkPriceBundleRow[], now: number): {
  listed: ListedPriceInput | null;
  estimate: EstimatedPriceInput | null;
} {
  const kept = rows.filter((row) => !row.menuOnly && !isCategoryQuarantined(row));
  const listed = cheapestDrinkOfNewestReading(
    kept.filter((row) => row.standing === "listed" && row.sourceUrl),
    (row) => irishBeerPintKey(row) ?? bundleRowDrinkKey(row), (row) => row, now,
    (row) => row.category === "beer" && row.lane === "listing-site" && isBranchBeerMenu(row.sourceUrl),
  );
  const estimate = cheapestDrinkOfNewestReading(
    kept.filter((row) => row.standing === "estimate" && row.basis && row.sampleSize), bundleRowDrinkKey, (row) => row, now,
  );
  return {
    listed: listed
      ? {
          priceGbp: listed.priceGbp,
          sourceUrl: listed.sourceUrl as string,
          observedAt: listed.observedAt,
          publisher: typeof listed.publisher === "string" ? listed.publisher.trim() || null : null,
          ...(listed.lane === "site-harvest" ? { provenance: "first-party", checkedAt: listed.observedAt } : {}),
          ...(listed.lane === "listing-site" ? { provenance: "third-party-reported" } : {}),
          ...(listed.drinkLabel !== undefined ? { drinkLabel: listed.drinkLabel } : {}),
          ...(listed.servingSize !== undefined ? { servingSize: listed.servingSize } : {}),
          ...(listed.assumedPint ? { assumedPint: true } : {}),
        }
      : null,
    estimate: estimate
      ? {
          priceGbp: estimate.priceGbp,
          basis: estimate.basis as string,
          sampleSize: estimate.sampleSize as number,
          computedAt: estimate.observedAt,
        }
      : null,
  };
}

/**
 * Those same two inputs, for the rows of one drink out of a whole pub's set.
 * The beer figure is the pub's pint figure, so only a pint row may give it
 * (`isBeerPintBundleRow`). A half, a bottle, a mixer or a cider filed as beer gives none.
 */
export function bundlePricesForCategory(
  rows: readonly UkPriceBundleRow[],
  category: string,
  now: number = Date.now(),
): { listed: ListedPriceInput | null; estimate: EstimatedPriceInput | null } {
  return bundlePriceInputs(rows.filter((row) =>
    row.category === category && (category !== BUNDLE_DEFAULT_CATEGORY || isBeerPintBundleRow(row)),
  ), now);
}

/**
 * The drink a pub's own price area is about. Beer is the lane the map rests in
 * (lib/drinkLanes.ts), so the sheet's price claim is a beer claim, and naming
 * it once here stops a surface reaching for a different drink's figure.
 */
export const BUNDLE_DEFAULT_CATEGORY = "beer";

/**
 * Which of two rows for one pub and one drink the bundle keeps. The builder
 * folds a lane's rows with it, and `bundlePriceInputs` keeps each drink's price
 * with it before it picks the cheapest drink.
 *
 * `priceObservationSupersedes` ranks dates relative to the caller's `now`.
 */
export function bundleRowSupersedes(
  candidate: UkPriceBundleRow,
  held: UkPriceBundleRow | undefined,
  now: number = Date.now(),
): boolean {
  if (!held) return true;
  // An extra branch drink can fill a menu gap, never displace a comparable listing.
  if (candidate.menuOnly && !held.menuOnly && isWetherspoonPricePage(candidate.sourceUrl)) return false;
  if (held.menuOnly && !candidate.menuOnly && isWetherspoonPricePage(held.sourceUrl)) return true;
  return priceObservationSupersedes(candidate, held, now);
}

/** One drink at one pub: its printed name, serving and price column. */
function bundleRowDrinkKey(row: Pick<UkPriceBundleRow, "drinkLabel" | "servingSize" | "priceColumn">): string {
  return `${bundleRowDedupeDrinkKey(row)}${row.priceColumn === undefined ? "" : `\0${row.priceColumn}`}`;
}

/** Shared collect key keeps named servings separate within each pub and lane. */
export function ukPriceBundleCollectKey(
  row: Pick<UkPriceBundleRow, "venueId" | "category" | "lane" | "drinkLabel" | "servingSize" | "priceColumn" | "guestAleVenueId">,
): string {
  return `${row.venueId} ${row.category} ${bundleRowDrinkKey(row)} ${row.lane}${row.guestAleVenueId ? " guest" : ""}`;
}

/** Rows grouped by the venue they are about, in the order the bundle states them. */
export function bundleRowsByVenue(
  rows: readonly UkPriceBundleRow[],
): Map<string, UkPriceBundleRow[]> {
  const byVenue = new Map<string, UkPriceBundleRow[]>();
  for (const row of rows) {
    const held = byVenue.get(row.venueId);
    if (held) held.push(row);
    else byVenue.set(row.venueId, [row]);
  }
  return byVenue;
}

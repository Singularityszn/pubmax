// THE CHEAPEST PINT WE CAN FIND, AND ONE OWNER FOR IT.
//
// Captain decisions 2 and 3, 1 Nov 2026 (docs/plans/LAUNCH_PLAN_2026-11-01.md):
// the launch story is the hunt for the UK's cheapest drink, framed "UK hunt,
// London deep". Every claim uses a real price with internal date evidence.
// About, Tonight and Discover use this eligibility policy.
//
// WHAT MAY WIN. Only a price the one decider (lib/priceTier.ts) calls `listed`
// or `confirmed`, carrying a named publisher and the source-read day or
// community observation day for that figure. An estimate is never called
// cheapest. Nothing here reads the modelling engine, and the bundle is narrowed
// by `authoritativeBundleRows`
// before anything else looks at it. A row without a date or a publisher cannot
// win, because a figure nobody can check is not a claim we make.
//
// TWO LANES, EACH READ BY ITS OWN EXISTING READER, NEVER RE-DECIDED HERE.
//
//   - London: the pubs in our London pub list with a listed cheapest pint
//     (`listedPriceCohort`, lib/pricedPubCount.ts, the same set an average is
//     taken over), each judged by `answerEvidenceFor` (lib/landingHero.ts), the
//     shared price-evidence rule. Not counted again.
//   - The UK price bundle (public/data/uk_prices/rows.json): beer rows only,
//     each pub's figure being the one its own venue sheet quotes
//     (`bundlePricesForCategory`), after the pint-row rule
//     (`isBeerPintBundleRow`, lib/beerPintServing.ts) has held out any
//     cider and any row whose own words or serving name a half, a third or a bottle.
//     Nothing is ever scaled.
//
// THE WETHERSPOON UK DATA IS NOT A LANE. The chain's directory carries no
// per-pub price (data/price_sources.json, wetherspoons-official), and the SpoonMe import is units per
// tenner, which by law may never become a price. London's Wetherspoon pints
// reach this module through the London lane like any other listed pint.
//
// THE HEADLINE BAR: A WINNER NAMES ITS DRINK (`huntRowNamesItsDrink`). The map
// reads an unstated measure as a pint, and that is right for a pin. It is not
// enough for "the cheapest pint in Britain": the first build of this module
// crowned a £2.00 taplist "beer" row (Enid Street Tavern, read 18 Oct 2026)
// that stated no drink and no serving, from a harvest whose other labels read
// "/" and "13.0% (", which is the shape of a third-pint price parsed loose.
// So a figure may stand in ANY line here (Britain's cheapest, a city's
// cheapest, London's dearest) only on a row whose own label names a drink in
// real words, or whose own serving field states a pint. The London list holds
// no serving field, so its row must name its pint (`pint_name`), and a row that
// names none cannot win. The measure law still holds out a half or a third
// first, and nothing is ever scaled.
//
// THE SECOND HEADLINE BAR: A WINNER'S PRICE WAS SEEN AT THAT PUB
// (`huntPriceIsCorroborated`). A figure may stand in any line here only when
// the pub's own page showed it, or a first-party source that names that same
// branch published it. Two winners failed this on 1 Nov 2026:
//
//   - London: £2.09 for Jaipur at J.J. Moon's, Tooting. Its row came from the
//     price site's raw embedded map alone; the pub's own page on that site
//     never showed it, which the London list builder records on the row
//     (`has_individual_pub_page_row` false and the note
//     `not_found_on_individual_pub_page_extract`, scripts/build_app_dataset.py).
//     613 London rows carry that note. A London row now wins only when the
//     pub's own page showed it, or when it was read off the pub's own website
//     (the note `price:first_party_web|<its own page>`). A pub whose cheapest
//     figure fails the bar drops out of the hunt rather than competing with a
//     dearer row, so the hunt never quotes a figure the pub's sheet does not.
//   - Birmingham: £4.95 at The Botanist Gas Street Basin, read off the chain's
//     Barnsley page (`/locations/barnsley/`). A bundle source URL that names a
//     branch (a path segment after `locations`, `venues`, `pubs` and kin) must
//     name THIS one, by a word of the pub's name, its city or its address; a
//     URL that names no branch is the pub's own site and passes, because the
//     harvest already refuses an estate page that names no pub. Simmons in
//     Camden was read off the Shoreditch page the same way.
//
// The bar is the headline's alone: the map and the venue sheet show what they
// showed before.
//
// A bar the public cannot walk into never wins (`isPublicRankablePub`, which
// also reads a students' union from its initials).
//
// THE FRONT DOOR NAMES ONLY THE PLACES THE PAGE NAMES. Britain's cheapest is
// taken from London and the named cities on the map and from nothing else: a
// pub outside every map city is not placed at all (the resolver answers null),
// and `buildCheapestHunt` refuses an unplaced row a second time, so a row with
// no city can never enter the hunt. The first build kept an "Elsewhere in
// Britain" row, and on 1 Nov 2026 its winner was a misfiled shot, "(red bull +
// Jägermeister) Baby Guinness" at £2.20, placed at "St Pauls Road" by the
// nearest-town guess. Outside the map cities we hold no review of the rows
// and no city page to check them against, so they make no claim here.
//
// Pure: no fs, no React. lib/cheapestHunt.server.ts wires the real reads.

import type { Route } from "next";

import { beerPintServing, effectiveBeerServing, isBeerPintBundleRow, isCiderLabel } from "@/lib/beerPintServing";
import { meetsPublishedPintBand } from "@/lib/priceRowEligibility.mjs";
import { headlineDrink } from "@/lib/headlineDrink";
import { isNonAlcoholicDrink } from "@/lib/nonAlcoholicDrinks";

import { CITIES, enabledCityContainingPoint, listEnabledCities, type CityId } from "@/lib/cities";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { cleanVenueName } from "@/lib/curatedVenueName.mjs";
import { isComparablePintServing, isPintServingField, pintObservationTime } from "@/lib/comparablePint.mjs";
import { answerEvidenceFor } from "@/lib/landingHero";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import { legacyPriceSeenAtPub, namedLegacyPintPriceSource } from "@/lib/legacyPriceEvidence.mjs";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { listedPriceCohort } from "@/lib/pricedPubCount";
import {
  authoritativeBundleRows,
  BUNDLE_DEFAULT_CATEGORY,
  bundlePricesForCategory,
  type UkPriceBundleRow,
} from "@/lib/ukPriceBundle";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import {
  venueBundlePrices,
  venuePriceLane,
  venuePriceLaneObservedGbp,
  venueSourcedPrice,
  type VenueBundlePrices,
} from "@/lib/venuePriceLane";
import { venueMapUrl } from "@/lib/venueMapUrl";
import type { Venue } from "@/lib/venues";

export type HuntStanding = "listed" | "confirmed";

/** Which reader a pint came through: our London pub list, or the UK price bundle. */
type HuntLane = "london-list" | "uk-bundle";

/** One pint that may stand in a "cheapest" line: a real figure, its source and its day. */
export type HuntPint = {
  venueId: string;
  pubName: string;
  /**
   * The map city the pub stands in. Null only for a row no lane should emit
   * (a pub outside every map city), which `buildCheapestHunt` refuses.
   */
  cityId: CityId | null;
  /** "London", "Manchester": the city the claim says the pub is in. */
  placeName: string;
  priceGbp: number;
  drinkLabel?: string | null;
  servingSize?: string | null;
  publisher: { label: string; url: string };
  /** ISO day (`YYYY-MM-DD`) of the source read or community observation, by standing. */
  observedOn: string;
  standing: HuntStanding;
  lane: HuntLane;
  /** Opens the pub on the map. */
  mapHref: Route;
};

/** Where a pub stands, as the claim prints it. The hunt's own resolver always names a map city. The UK town pages place pubs outside one. */
type HuntPlace = {
  cityId: CityId | null;
  placeName: string;
  /** The pub's name when the bundle row does not state one. */
  pubName: string | null;
  /** The pub's own address where a list holds one, for the branch check. */
  address: string | null;
  /** The pub's own point, for a base pub the map opens from a hint. */
  point: { lat: number; lng: number } | null;
};

export type HuntPlaceResolver = (
  venueId: string,
  rows: readonly UkPriceBundleRow[],
) => HuntPlace | null;

/** What the resolver reads, loaded by the server wiring. */
export type HuntPlaceSources = {
  /** Current public map names for regional price rows with no pub name. */
  regionalPubNames?: ReadonlyMap<string, string>;
  /** Our London pub list, by venue id: the name a row may not state, the address and the point. */
  londonPubs: ReadonlyMap<string, { name: string; address: string; lat?: number; lng?: number }>;
  /** The national base pubs, by venue id, each with its own point and address. It may hold closed pubs, which readHunt drops by date. */
  basePubs: ReadonlyMap<string, { name: string; address: string; lat: number; lng: number }>;
  /**
   * Whether a point is inside one of London's 33 boroughs. London's map box
   * also holds Borehamwood, Watford and Dartford, and a pub there is not "in
   * London". Absent, the box alone answers.
   */
  inLondon?: HuntInLondon;
};

export type HuntInLondon = (lat: number, lng: number) => boolean;

/** One city result, with its eligible pint or absence state. */
type HuntCityRow = {
  cityId: CityId;
  cityName: string;
  pint: HuntPint | null;
  /**
   * True when the city has no winner but DOES hold a published pint price that
   * names no pint (`bundlePintCities`), so its row may not say it has no
   * prices.
   */
  unnamedPricesHeld: boolean;
  /** The city's own price door, used when the city has no winner. */
  logHref: Route;
};

export type CheapestHunt = {
  /**
   * The cheapest pint we can find in Britain, or null: the cheapest mapped
   * city result, never an unplaced row.
   */
  britain: HuntPint | null;
  /** Every city on the map, in the map's own order, priced or not. */
  cities: HuntCityRow[];
  /** The London pub whose cheapest pint is the dearest we hold, or null. */
  londonDearest: HuntPint | null;
};

function isoDay(value: string | null | undefined): string | null {
  const ms = pintObservationTime(value);
  return ms === null ? null : new Date(ms).toISOString().slice(0, 10);
}

/**
 * Cheapest first; at one price the freshest read, then the pub's name, then
 * its id, so the prerendered document names the same pub on every build.
 */
function compareHuntPints(left: HuntPint, right: HuntPint): number {
  return (
    left.priceGbp - right.priceGbp ||
    right.observedOn.localeCompare(left.observedOn) ||
    left.pubName.localeCompare(right.pubName, "en-GB") ||
    left.venueId.localeCompare(right.venueId)
  );
}

/** An ABV figure ("13.0%", "4,5 %"), which is a number about a drink, never its name. */
const ABV_FIGURE = /\d+(?:[.,]\d+)?\s*%/g;
/** One word of two letters or more, in any script. */
const DRINK_WORD = /\p{L}{2,}/u;

/** Whether a printed label is real words, once ABV figures and punctuation are set aside. */
function labelNamesADrink(label: unknown): boolean {
  return typeof label === "string" && DRINK_WORD.test(label.replace(ABV_FIGURE, " "));
}

/**
 * THE HEADLINE BAR (see the header): may this row's figure stand in a
 * "cheapest" or "dearest" line? Only when the row NAMES ITS DRINK, by a label
 * in real words (not empty, not punctuation, not an ABV fragment such as
 * "13.0% (") or by a serving field that states a pint. A row that states
 * neither may be a third, a taster or a garbled parse, and the front door does
 * not stake a national claim on it.
 */
export function huntRowNamesItsDrink(row: {
  drinkLabel?: string | null;
  servingSize?: string | null;
}): boolean {
  return !isNonAlcoholicDrink(row.drinkLabel ?? "") && (isPintServingField(row.servingSize) || isPintServingField(row.drinkLabel) ||
    (labelNamesADrink(row.drinkLabel) && headlineDrink(row.drinkLabel) !== null));
}

/** Path words after which a chain's URL names one of its branches. */
const BRANCH_PATH_WORDS: ReadonlySet<string> = new Set([
  "location", "locations", "venue", "venues", "pub", "pubs", "branch", "branches",
  "bar", "bars", "restaurant", "restaurants", "our-pubs", "our-venues", "find-us",
]);

/** Words that say nothing about WHICH branch: page words, pub words, street words. */
const NOT_A_BRANCH_WORD: ReadonlySet<string> = new Set([
  "the", "and", "pub", "pubs", "bar", "bars", "inn", "arms", "tavern", "hotel", "house",
  "club", "kitchen", "cocktail", "cocktails", "restaurant", "menu", "menus", "drink",
  "drinks", "food", "whats", "what", "offers", "events", "page", "home", "index", "html",
  "street", "road", "lane", "avenue", "square", "place", "high", "upper", "lower",
]);

/** The distinctive words of a name, a city or an address, lower case. */
function branchWords(...texts: readonly (string | null | undefined)[]): string[] {
  return texts
    .flatMap((text) =>
      (text ?? "").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").split(/[^a-z]+/),
    )
    .filter((word) => word.length >= 3 && !NOT_A_BRANCH_WORD.has(word));
}

/** Whether a source URL names a branch, and if so whether it is this one. */
function sourceNamesNoOtherBranch(sourceUrl: string, ownWords: readonly string[]): boolean {
  let segments: string[];
  try {
    segments = new URL(sourceUrl).pathname.toLowerCase().split("/").filter(Boolean);
  } catch {
    return false;
  }
  const at = segments.findIndex((segment) => BRANCH_PATH_WORDS.has(segment));
  if (at === -1) return true;
  const named = branchWords(...segments.slice(at + 1));
  if (named.length === 0) return true;
  const own = new Set(ownWords);
  return named.some((word) => own.has(word));
}

/** The evidence one candidate row carries, in the lane it came down. */
export type HuntEvidence =
  | {
      lane: "london-list";
      row: Pick<Venue["prices"][number], "has_individual_pub_page_row" | "data_quality_notes" | "pub_url">;
    }
  | {
      lane: "uk-bundle";
      sourceUrl: string | null;
      /** The pub's own name, its city and its address, as `branchWords` reads them. */
      pub: { name: string; placeName: string; address: string | null };
    };

/**
 * THE SECOND HEADLINE BAR (see the header): was this price seen AT THIS PUB?
 * A London row passes when the pub's own page on the price site showed it, or
 * when it was read off the pub's own website; a bundle row passes when its
 * source URL names no branch, or names this one. Everything else may stay on
 * the map and the sheet, and may not stand in a cheapest or dearest line.
 */
export function huntPriceIsCorroborated(evidence: HuntEvidence): boolean {
  if (evidence.lane === "london-list") return legacyPriceSeenAtPub(evidence.row);
  if (!evidence.sourceUrl) return false;
  const { name, placeName, address } = evidence.pub;
  return sourceNamesNoOtherBranch(evidence.sourceUrl, branchWords(name, placeName, address));
}

/**
 * The London list's own evidence for both headline bars: the rows that carry
 * the figure, name their pint with no half or third in that name, and were
 * seen at this pub. The list states no serving field, so the name is the only
 * evidence of the drink it holds.
 */
function londonFigureRows(venue: Venue, priceGbp: number): Venue["prices"] {
  return venue.prices.filter(
    (price) =>
      typeof price.price_gbp === "number" &&
      Math.abs(price.price_gbp - priceGbp) < 0.005 &&
      huntRowNamesItsDrink({ drinkLabel: price.pint_name }) &&
      isComparablePintServing({ measure: price.measure, cheapestPint: price.pint_name }) &&
      !isCiderLabel(price.pint_name) &&
      huntPriceIsCorroborated({ lane: "london-list", row: price }),
  );
}

/**
 * The London lane: each pub in our list with its own listed cheapest pint,
 * read the way the landing's pub card reads it. A pub whose figure does not
 * stand as `listed` with a publisher and a read day, names no pint, or was
 * not seen at the pub, is not a candidate: it does not compete with a dearer
 * row, so the hero never quotes a figure the pub's own sheet does not show.
 */
export function londonHuntPints(
  venues: readonly Venue[],
  inLondon: HuntInLondon = () => true,
  byVenue?: ReadonlyMap<string, readonly UkPriceBundleRow[]>,
): HuntPint[] {
  const pints: HuntPint[] = [];
  for (const venue of listedPriceCohort(venues)) {
    if (!isPublicRankablePub(venue) || !inLondon(venue.latitude, venue.longitude)) continue;
    const priceGbp = venue.cheapestPrice as number;
    const rowsAtPub = byVenue?.get(venue.id);
    const bundle = rowsAtPub ? runtimeBundlePricesForCategory(rowsAtPub, BUNDLE_DEFAULT_CATEGORY) : venueBundlePrices(venue);
    const displayed = huntPinGbp(venue, venueSourcedPrice(venue), bundle);
    if (displayed !== priceGbp) continue;
    const rows = londonFigureRows(venue, priceGbp);
    if (rows.length === 0) continue;
    // The publisher and the day come from the corroborated row itself.
    const evidence = answerEvidenceFor({ priceGbp, prices: rows });
    const observedOn = isoDay(evidence.observedOn);
    if (!evidence.publisher || !observedOn || evidence.standing !== "listed") continue;
    const selected = rows.find((row) => namedLegacyPintPriceSource(row)?.url === evidence.publisher?.url);
    pints.push({
      venueId: venue.id,
      pubName: venue.name,
      cityId: "london",
      placeName: CITIES.london.displayName,
      priceGbp,
      drinkLabel: selected?.pint_name?.trim() || null,
      servingSize: "pint",
      publisher: evidence.publisher,
      observedOn,
      standing: "listed",
      lane: "london-list",
      mapHref: venueMapUrl(venue.id),
    });
  }
  return pints;
}

/**
 * The figure the pub's map pin prints, read through the map's own lane
 * (`venuePriceLane`), or null when the pin shows no recorded price. A city's
 * cheapest is only ever a figure the map shows for that pub.
 */
function huntPinGbp(
  venue: Parameters<typeof venuePriceLane>[0],
  sourcedPrice: Parameters<typeof venuePriceLane>[2],
  bundle: VenueBundlePrices,
): number | null {
  const lane = venuePriceLane(venue, null, sourcedPrice, bundle);
  return lane ? venuePriceLaneObservedGbp(lane) : null;
}

type BundleFigure = Pick<HuntPint, "priceGbp" | "publisher" | "observedOn" | "standing" | "drinkLabel" | "servingSize">;

function bundleFigures(rows: readonly UkPriceBundleRow[]): BundleFigure[] {
  const figures: BundleFigure[] = [];
  const listed = bundlePricesForCategory(rows, BUNDLE_DEFAULT_CATEGORY).listed;
  const listedDay = isoDay(listed?.observedAt);
  if (listed?.publisher && listedDay) {
    figures.push({
      priceGbp: listed.priceGbp,
      drinkLabel: listed.drinkLabel?.trim() || null,
      servingSize: listed.servingSize ?? "pint",
      publisher: { label: listed.publisher, url: listed.sourceUrl },
      observedOn: listedDay,
      standing: "listed",
    });
  }
  for (const row of rows) {
    if (row.standing !== "confirmed") continue;
    const publisher = row.publisher?.trim();
    const day = isoDay(row.observedAt);
    if (!publisher || !row.sourceUrl || !day) continue;
    figures.push({
      priceGbp: row.priceGbp,
      drinkLabel: row.drinkLabel?.trim() || null,
      servingSize: row.servingSize ?? "pint",
      publisher: { label: publisher, url: row.sourceUrl },
      observedOn: day,
      standing: "confirmed",
    });
  }
  return figures;
}

/**
 * The bundle lane: one pint per pub, the cheapest figure that pub may claim,
 * placed in a map city by `placeOf`. A pub the resolver cannot place in one is
 * left out. Only rows that clear the headline bar (`huntRowNamesItsDrink`)
 * are read.
 */
export function bundleHuntPints(
  byVenue: ReadonlyMap<string, readonly UkPriceBundleRow[]>,
  placeOf: HuntPlaceResolver,
): HuntPint[] {
  return bundlePubPints(byVenue, placeOf, true);
}

/**
 * Pubs holding a published, dated price, whether or not it clears the headline naming bar.
 * Consumers distinguish their cities from cities with no published price.
 */
export function bundlePintCities(
  byVenue: ReadonlyMap<string, readonly UkPriceBundleRow[]>,
  placeOf: HuntPlaceResolver,
): { venueId: string; cityId: CityId }[] {
  return bundlePubPints(byVenue, placeOf, false).flatMap(({ venueId, cityId }) => cityId ? [{ venueId, cityId }] : []);
}

function huntPintRows(
  rows: readonly UkPriceBundleRow[],
  originalServings?: Map<UkPriceBundleRow, string | null | undefined>,
): UkPriceBundleRow[] {
  return authoritativeBundleRows(rows).flatMap((row) => {
    if (!meetsPublishedPintBand(row)) return [];
    if (!beerPintServing(row.category, row.servingSize, row.drinkLabel, true) || isNonAlcoholicDrink(row.drinkLabel ?? "")) return [];
    const servingSize = effectiveBeerServing(row.category, row.servingSize ?? null, row.drinkLabel);
    const normalized = { ...row, servingSize: servingSize ?? undefined };
    originalServings?.set(normalized, row.servingSize);
    return isBeerPintBundleRow(normalized) ? [normalized] : [];
  });
}

export function huntNeedsPubName(rows: readonly UkPriceBundleRow[]): boolean {
  const pints = huntPintRows(rows);
  return pints.length > 0 && !pints.some((row) => row.name?.trim());
}

/** A curated London pub shows its reviewed name. The price row's own name still does the branch check. */
function huntShownName(venueId: string, name: string): string {
  return isNationalBaseVenueId(venueId) || cityIdFromVenueId(venueId) ? name : cleanVenueName(name, venueId);
}

function bundlePubPints(
  byVenue: ReadonlyMap<string, readonly UkPriceBundleRow[]>,
  placeOf: HuntPlaceResolver,
  namedOnly: boolean,
): HuntPint[] {
  const pints: HuntPint[] = [];
  for (const [venueId, all] of byVenue) {
    const originalServings = new Map<UkPriceBundleRow, string | null | undefined>();
    const pintRows = huntPintRows(all, originalServings);
    if (pintRows.length === 0) continue;
    const place = placeOf(venueId, pintRows);
    if (!place) continue;
    const pubName = pintRows.find((row) => row.name?.trim())?.name?.trim() ?? place.pubName;
    if (!pubName || !isPublicRankablePub({ venueId, name: pubName })) continue;
    // The sheet's own reading, taken over the rows that were seen at THIS pub
    // and, for a winner, rows that name their drink or state a pint.
    const pub = { name: pubName, placeName: place.placeName, address: place.address };
    const beer = pintRows.filter(
      (row) =>
        huntPriceIsCorroborated({ lane: "uk-bundle", sourceUrl: row.sourceUrl, pub }) &&
        (!namedOnly || huntRowNamesItsDrink({ ...row, servingSize: originalServings.get(row) })),
    );
    if (beer.length === 0) continue;
    const displayedListed = bundlePricesForCategory(pintRows, BUNDLE_DEFAULT_CATEGORY).listed;
    const figures = bundleFigures(beer);
    const figure = displayedListed
      ? figures.find((candidate) => candidate.standing === "listed" && candidate.priceGbp === displayedListed.priceGbp && candidate.publisher.url === displayedListed.sourceUrl && candidate.observedOn === isoDay(displayedListed.observedAt))
      : figures.sort((a, b) => a.priceGbp - b.priceGbp || b.observedOn.localeCompare(a.observedOn))[0];
    if (!figure) continue;
    // A base pub opens from its own point (`at=`, lib/mapSelectionHistory.ts),
    // the way the map's own share of a base pub does.
    const pubHref: string = venueMapUrl(venueId);
    const mapHref = (
      place.point && isNationalBaseVenueId(venueId)
        ? `${pubHref}&at=${formatSelectionHint(place.point.lat, place.point.lng)}`
        : pubHref
    ) as Route;
    pints.push({
      venueId,
      pubName: huntShownName(venueId, pubName),
      cityId: place.cityId,
      placeName: place.placeName,
      ...figure,
      lane: "uk-bundle",
      mapHref,
    });
  }
  return pints;
}

/**
 * Where a bundle pub stands: always a city on the map, or nowhere. A curated
 * id names its own city; a national base pub is placed by its own point, and
 * only inside a map city, and for London only inside a London borough
 * (`inLondon`). A London list pub outside every borough is not placed
 * either. A base id on its own says nothing about where the
 * pub is (lib/cityVenueIds.ts), so a base pub with no point, or one outside
 * every map city, is not placed and makes no claim.
 */
export function huntPlaceResolver(sources: HuntPlaceSources): HuntPlaceResolver {
  const outsideLondon = (point: { lat: number; lng: number } | null) =>
    point !== null && sources.inLondon?.(point.lat, point.lng) === false;
  return (venueId, rows) => {
    const own = rows.find((row) => typeof row.lat === "number" && typeof row.lng === "number");
    const rowPoint = own ? { lat: own.lat as number, lng: own.lng as number } : null;
    if (isNationalBaseVenueId(venueId)) {
      const base = sources.basePubs.get(venueId);
      // An id the catalogue does not know is not named. Closed pubs are dropped later, by readHunt.
      if (!base) return null;
      const point = rowPoint ?? { lat: base.lat, lng: base.lng };
      const city = enabledCityContainingPoint(point.lat, point.lng);
      if (!city || (city.id === "london" && outsideLondon(point))) return null;
      return { cityId: city.id, placeName: city.displayName, pubName: base.name, address: base.address, point };
    }
    const cityId = cityIdFromVenueId(venueId);
    if (cityId) {
      const pubName = sources.regionalPubNames?.get(venueId) ?? null;
      return { cityId, placeName: CITIES[cityId].displayName, pubName, address: null, point: null };
    }
    const london = sources.londonPubs.get(venueId);
    const listed = typeof london?.lat === "number" && typeof london.lng === "number" ? { lat: london.lat, lng: london.lng } : null;
    if (outsideLondon(listed ?? rowPoint)) return null;
    return {
      cityId: "london",
      placeName: CITIES.london.displayName,
      pubName: london?.name ?? null,
      address: london?.address ?? null,
      point: null,
    };
  };
}

/** One pint per pub: where both lanes hold the same pub, its cheaper claim. */
function cheapestPerPub(pints: readonly HuntPint[]): HuntPint[] {
  const byVenue = new Map<string, HuntPint>();
  for (const pint of pints) {
    const held = byVenue.get(pint.venueId);
    if (!held || compareHuntPints(pint, held) < 0) byVenue.set(pint.venueId, pint);
  }
  return [...byVenue.values()];
}

function cheapestOf(pints: readonly HuntPint[]): HuntPint | null {
  return [...pints].sort(compareHuntPints)[0] ?? null;
}

/** One city's pints, already one per pub, in the hunt's own order. */
function cityPintsOf(perPub: readonly HuntPint[], cityId: CityId): HuntPint[] {
  return perPub.filter((candidate) => candidate.cityId === cityId).sort(compareHuntPints);
}

/**
 * Every pint that may stand in one map city's "cheapest" line, one per pub
 * (its cheaper claim when both lanes know it), cheapest first in the hunt's
 * own order: the price, then the freshest read, the pub's name and its id.
 * The city's row in `buildCheapestHunt` is the first of these, so a page that
 * lists a city's cheapest pints (Tonight's "Cheapest in London") opens on the
 * pub the front door names for that city, and never on a row the headline
 * bars hold out. It carries no dearest: that stays the press card's.
 */
export function huntCityPints(pints: readonly HuntPint[], cityId: CityId): HuntPint[] {
  return cityPintsOf(cheapestPerPub(pints), cityId);
}

/**
 * The whole hunt from both lanes: every map city's cheapest (or its honest
 * empty line), Britain's cheapest taken from those city winners alone, and
 * the London pub whose cheapest pint is the dearest we hold.
 *
 * THE DEAREST IS A PUB'S CHEAPEST PINT, READ FROM OUR LONDON PUB LIST ALONE.
 * "The dearest pint" over every row would crown a cocktail or a bottle; the
 * pub where even the cheapest pint costs the most is a claim the data can
 * stand behind, and it is the dearest the borough fact blocks already print
 * (lib/pintFacts.ts), over the same list. The bundle stays out of it on
 * evidence: its dearest London "beer" on 1 Nov 2026 was an £11 line that read
 * "Fish Finger haddock, tartare sauce", which a press card may never quote.
 */
export function buildCheapestHunt(
  pints: readonly HuntPint[],
  /** Cities holding a published pint price that names no pint (`bundlePintCities`). */
  unnamedPriceCities: ReadonlySet<CityId> = new Set(),
): CheapestHunt {
  const perPub = cheapestPerPub(pints);
  const cities = listEnabledCities().map((city): HuntCityRow => {
    const pint = cityPintsOf(perPub, city.id)[0] ?? null;
    return {
      cityId: city.id,
      cityName: city.displayName,
      pint,
      unnamedPricesHeld: pint === null && unnamedPriceCities.has(city.id),
      logHref: cityAwareMapPath(city.id, "log=1"),
    };
  });
  const londonList = pints.filter((pint) => pint.lane === "london-list" && pint.cityId === "london");
  const londonDearest =
    [...londonList].sort(
      (a, b) =>
        b.priceGbp - a.priceGbp ||
        b.observedOn.localeCompare(a.observedOn) ||
        a.pubName.localeCompare(b.pubName, "en-GB") ||
        a.venueId.localeCompare(b.venueId),
    )[0] ?? null;
  // The national winner must belong to an enabled city.
  const britain = cheapestOf(
    cities.flatMap((row) => (row.pint ? [row.pint] : [])),
  );
  return { britain, cities, londonDearest };
}

/** "Listed by" or "Confirmed by", the verb the standing has earned. */
export function huntSourceVerb(standing: HuntStanding): string {
  return standing === "confirmed" ? "Confirmed by" : "Listed by";
}

import { planCommunityCategory, type PlanDrink } from "@/lib/planDrinkServing";
import { comparablePint } from "@/lib/comparablePint.mjs";
import type { ConciergeVenue } from "@/lib/concierge/rank";
import { formatGbp } from "@/lib/formatGbp";
import { canAffectRoute, type NightSignalClaim } from "@/lib/nightSignalClaims";
import { CATEGORY_META, type DrinkCategory } from "@/lib/drinks";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import type { NightContext } from "@/lib/nightPlanning";
import type { PlanningWeather } from "@/lib/weatherSnapshots";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { nearestStaticStation } from "@/lib/staticStations";

type ScoreAccumulator = { score: number; reasons: string[] };

export function planScoringDrinkCategory(
  context: PlanDrink,
): DrinkCategory | null {
  if (!context.drinkServing && context.drinkCategory === "soft-drink") return "soft-drink";
  return planCommunityCategory(context);
}

/**
 * On a pints ask, a pub with a recorded pint outranks one with none unless the
 * priced pub is a long walk further (2 points per km by day): the plan can then
 * show what the round costs.
 */
const PLAN_RECORDED_PINT_LIFT = 3;

function priceAndZeroProof(
  venue: ConciergeVenue,
  context: NightContext,
  naLensPrices: ReadonlyMap<string, MapLensPrice> | undefined,
  drinkLensPrices: ReadonlyMap<string, MapLensPrice> | undefined,
): ScoreAccumulator {
  const reasons: string[] = [];
  let score = 0;
  const category = planScoringDrinkCategory(context);
  let categoryPriceExplained = false;
  const pint = planUsesPintPrices(context) ? comparablePint(venue) : null;
  if (pint !== null) {
    score += PLAN_RECORDED_PINT_LIFT;
    reasons.push(`pints from ${formatGbp(pint)}`);
  }
  if (context.budget === "value") {
    if (category) {
      const price = drinkLensPrices?.get(venue.id);
      if (price?.category === category && price.priceGbp > 0) {
        score += Math.min(5, 10 / price.priceGbp);
        categoryPriceExplained = true;
        reasons.push(`corroborated community ${CATEGORY_META[category].label.toLowerCase()} price ${formatGbp(price.priceGbp)}`);
      }
    } else if (pint !== null) {
      score += Math.max(0, 7 - pint);
    }
  } else if (context.budget === "treat" && (venue.amenities.cocktails || venue.hasStory)) {
    score += 1.5;
    reasons.push("fits a treat-night brief");
  }
  if (context.zeroProof) {
    // A corroborated alcohol-free price is the same trust seam as pint pricing
    // (trustedNoAlcoholLensPrices), so it earns the strong signal. The venue
    // dataset amenity is a name-match guess, so it earns a weaker signal and
    // only when no corroborated price exists. A venue with neither stays
    // neutral - it never scores below a venue this style has no evidence on.
    const explicitSoftDrink = context.drinkCategory === "soft-drink";
    const naPrice = context.drinkServing ? undefined : (explicitSoftDrink ? drinkLensPrices : naLensPrices)?.get(venue.id);
    if (naPrice !== undefined && (!explicitSoftDrink || naPrice.category === category)) {
      score += 4;
      if (!explicitSoftDrink) reasons.push(`corroborated alcohol-free price from ${formatGbp(naPrice.priceGbp)}`);
      else if (!categoryPriceExplained) reasons.push(`corroborated soft drinks price from ${formatGbp(naPrice.priceGbp)}`);
    } else if (!explicitSoftDrink && venue.amenities.nonAlcoholic === true) {
      score += 1.5;
      reasons.push("confirmed alcohol-free option in the Venue Dataset");
    }
  }
  return { score, reasons };
}

/** Soft boost for directory-matched Spoons; never invents a price. */
const WETHERSPOONS_DIRECTORY_PREFER_BOOST = 4;

function wetherspoonsDirectoryPrefer(
  venue: ConciergeVenue,
  context: NightContext,
  matchedIds: ReadonlySet<string> | undefined,
): ScoreAccumulator {
  if (!context.wetherspoonsPreferred || !matchedIds?.has(venue.id)) {
    return { score: 0, reasons: [] };
  }
  return {
    score: WETHERSPOONS_DIRECTORY_PREFER_BOOST,
    reasons: ["matched the first-party J D Wetherspoon directory"],
  };
}

function occasionFit(venue: ConciergeVenue, context: NightContext): ScoreAccumulator {
  const reasons: string[] = [];
  let score = 0;
  if ((context.daypart === "late_night" || context.daypart === "get_home") && venue.amenities.food) {
    score += 1.5;
    reasons.push("food-aware late stop");
  }
  if (context.partyType === "work" && venue.amenities.food) {
    score += 1;
    reasons.push("works for a group with food backup");
  }
  if (context.foodNeeds.length > 0 && venue.amenities.food) {
    score += 2;
    reasons.push("matched the food need at venue level");
  }
  return { score, reasons };
}

/** A station this close counts as "near a station" for a tube or station word. */
export const PLAN_NEAR_STATION_METRES = 600;

/**
 * The listed station within PLAN_NEAR_STATION_METRES of a point, or null. The
 * bundled table (lib/staticStations.ts) holds central interchanges only, so a
 * null is no proof that a pub is far from a station.
 */
export function planNearStationName(lat: number, lng: number): string | null {
  const nearest = nearestStaticStation(lat, lng);
  return nearest && nearest.distanceM <= PLAN_NEAR_STATION_METRES ? nearest.name : null;
}

/**
 * Soft preferences a reader can name that no record can enforce: a tube or
 * station word lifts pubs near a listed station, and a dietary word lifts pubs
 * that publish a menu link. Neither removes a pub from the route.
 */
function namedPreferenceFit(
  venue: ConciergeVenue,
  context: NightContext,
  menuLinkVenueIds: ReadonlySet<string> | undefined,
): ScoreAccumulator {
  const reasons: string[] = [];
  let score = 0;
  if (context.transportConstraints.includes("tube")) {
    const station = planNearStationName(venue.lat, venue.lng);
    if (station) {
      score += 1.5;
      reasons.push(`within ${PLAN_NEAR_STATION_METRES} m of ${station} station`);
    }
  }
  if (menuLinkVenueIds?.has(venue.id)) {
    score += 2;
    reasons.push("publishes a menu link");
  }
  return { score, reasons };
}

function atmosphereFit(
  venue: ConciergeVenue,
  context: NightContext,
  weather: PlanningWeather | null,
): ScoreAccumulator {
  const reasons: string[] = [];
  let score = 0;
  if (context.atmosphere.includes("historic") && venue.hasStory) {
    score += 2;
    reasons.push("historic character");
  }
  if (context.atmosphere.includes("garden") && venue.amenities.beerGarden) {
    if (weather?.kind === "warm-dry") {
      score += 2;
      reasons.push("fetchedAt" in weather
        ? "beer garden on record, warm and dry forecast"
        : `beer garden on record; cached ${weather.source.publisher} weather supports it`);
    } else if (weather?.kind === "rainy" || weather?.kind === "cold") {
      score -= 1.5;
      reasons.push("fetchedAt" in weather
        ? `beer garden on record, ${weather.kind} forecast`
        : `beer garden on record; cached weather is ${weather.kind}`);
    } else {
      score += 0.75;
      reasons.push("beer garden on record; weather details are missing or unclear");
    }
  }
  if (context.atmosphere.includes("sports") && venue.amenities.liveSports) {
    score += 1.5;
    reasons.push("sports-friendly");
  }
  if ((context.atmosphere.includes("music") || context.atmosphere.includes("lively")) && venue.amenities.liveMusic) {
    score += 1.25;
    reasons.push("livelier atmosphere signal");
  }
  if (context.atmosphere.includes("quiet") && (venue.amenities.liveMusic || venue.amenities.liveSports)) score -= 2;
  return { score, reasons };
}

function liveSignals(
  context: NightContext,
  tonightEvents: readonly WhatsOnRow[],
  signalClaims: readonly NightSignalClaim[],
): ScoreAccumulator {
  const reasons: string[] = [];
  let score = 0;
  for (const event of tonightEvents) {
    const matchesBrief = (event.kind === "music" && (context.atmosphere.includes("music") || context.atmosphere.includes("lively")))
      || (event.kind === "sport" && context.atmosphere.includes("sports"));
    score += matchesBrief ? 2 : 0.5;
    reasons.push(`Tonight: ${event.title} (${event.confidence})`);
  }
  for (const signal of signalClaims) {
    if (canAffectRoute(signal)) score += signal.routeEffect === "boost" ? 2 : -3;
    reasons.push(`Reviewed signal: ${signal.claim}`);
  }
  return { score, reasons };
}

export function scoreVenueForPlan(
  venue: ConciergeVenue,
  context: NightContext,
  distance: number,
  tonightEvents: readonly WhatsOnRow[],
  signalClaims: readonly NightSignalClaim[],
  weather: PlanningWeather | null,
  naLensPrices?: ReadonlyMap<string, MapLensPrice>,
  wetherspoonsMatchedIds?: ReadonlySet<string>,
  drinkLensPrices?: ReadonlyMap<string, MapLensPrice>,
  menuLinkVenueIds?: ReadonlySet<string>,
): { score: number; reasons: string[] } {
  const pieces = [
    priceAndZeroProof(venue, context, naLensPrices, drinkLensPrices),
    wetherspoonsDirectoryPrefer(venue, context, wetherspoonsMatchedIds),
    occasionFit(venue, context),
    atmosphereFit(venue, context, weather),
    liveSignals(context, tonightEvents, signalClaims),
    namedPreferenceFit(venue, context, menuLinkVenueIds),
  ];
  return {
    score: pieces.reduce((sum, piece) => sum + piece.score, 0)
      - distance * (context.daypart === "late_night" || context.daypart === "get_home" ? 3 : 2),
    reasons: pieces.flatMap((piece) => piece.reasons),
  };
}

function missingPlanContextEvidence(
  context: NightContext,
  answered: { accessibilityEnforced: boolean; allZeroProofConfirmed: boolean },
): string[] {
  const missing: string[] = [];
  if (context.accessibility.length > 0 && !answered.accessibilityEnforced) missing.push("venue_accessibility");
  // A walking word is met by the route's own leg rule; any other transport word
  // asks for transport evidence the dataset does not hold for every pub.
  if (context.transportConstraints.some((need) => need !== "walking")) missing.push("per_venue_transport");
  if (context.zeroProof && !answered.allZeroProofConfirmed) missing.push("zero_proof_options");
  if (context.foodNeeds.some((need) => ["kebab", "halal", "vegan", "vegetarian"].includes(need))) {
    missing.push("food_terminal_specificity");
  }
  return missing;
}

export function planGenerationEvidenceGaps(input: {
  context: NightContext;
  accessibilityEnforced: boolean;
  hasDatedWindow: boolean;
  allOpeningListed: boolean;
  hasCompletePriceEvidence: boolean;
  allZeroProofConfirmed: boolean;
  hasTonightEvidence: boolean;
  hasWeatherEvidence: boolean;
}): { contextEvidenceGaps: string[]; operationalEvidenceGaps: string[] } {
  const contextEvidenceGaps = missingPlanContextEvidence(input.context, input);
  if ((input.context.budgetLimitPence !== null || input.context.budget === "value") && !input.hasCompletePriceEvidence) {
    contextEvidenceGaps.push("price_evidence");
  }
  const operationalEvidenceGaps = input.hasDatedWindow && input.allOpeningListed
    ? []
    : ["current_opening_hours"];
  if ((input.context.groupSize ?? 1) > 1) operationalEvidenceGaps.push("get_in_estimates");
  if (input.context.atmosphere.some((value) => ["lively", "music", "sports"].includes(value))
    && !input.hasTonightEvidence) operationalEvidenceGaps.push("tonight_event_evidence");
  if (input.context.atmosphere.includes("garden") && !input.hasWeatherEvidence) operationalEvidenceGaps.push("live_weather");
  return { contextEvidenceGaps, operationalEvidenceGaps };
}

function routeCheck(code: string): string | null {
  switch (code) {
    case "selected_drink_price_index":
    case "price_coverage":
    case "price_evidence":
      return null;
    case "venue_density":
      return "backup pubs";
    case "route_feasibility":
      return "walking distances";
    case "identity_conflict":
    case "stale_review":
    case "unreviewed_source":
      return "names and addresses";
    case "opening_hours":
    case "current_opening_hours":
      return "opening times";
    case "amenity_coverage":
      return "facilities";
    case "venue_accessibility":
      return "access at each pub";
    case "transport_anchor":
    case "per_venue_transport":
      return "local transport";
    case "terminal_get_home":
      return "last services home";
    case "terminal_food":
      return "kitchen hours";
    case "food_terminal_specificity":
      return "menus";
    case "zero_proof_options":
      return "alcohol-free drinks";
    case "get_in_estimates":
      return "room for your group";
    case "tonight_event_evidence":
      return "tonight’s events";
    case "live_weather":
      return "weather";
    default:
      return "the stops";
  }
}

export function planEvidenceWarnings(missing: readonly string[]): string[] {
  const checks = new Set<string>();
  for (const code of missing) {
    const check = routeCheck(code);
    if (check) checks.add(check);
  }
  return checks.size ? [`Check ${new Intl.ListFormat("en-GB").format(checks)}.`] : [];
}

/**
 * The one warning a dietary word earns, or none. The planner reads no menu, so
 * it says so, then says how many of the chosen stops publish a menu link.
 */
export function planDietaryMenuWarning(
  dietaryMenu: { need: string; menuLinkVenueIds: ReadonlySet<string> } | null,
  stopVenueIds: readonly string[],
): string[] {
  if (!dietaryMenu) return [];
  const { need, menuLinkVenueIds } = dietaryMenu;
  const cannotCheck = need === "allergy"
    ? "We can't check menus for allergies."
    : `We can't check ${need} menus or allergens.`;
  const withLink = stopVenueIds.filter((id) => menuLinkVenueIds.has(id)).length;
  const menus = withLink === 0
    ? "Ask each pub before you order."
    : withLink === stopVenueIds.length
      ? "These stops publish a menu link."
      : "Some of these stops publish a menu link. Ask the others before you order.";
  return [`${cannotCheck} ${menus}`];
}

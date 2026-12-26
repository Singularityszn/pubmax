import "server-only";

// What the Pub Pal's draft says about each stop: the pint, and the walk to it.
// The figure is the one the pub's page shows. A stop whose prices could not
// all be read carries none, so a failed read never becomes an estimate.

import { askIntent } from "@/lib/ask/nearestPicks";
import { palCommunityPrices, palRecordedPint } from "@/lib/ask/palCommunityPrices.server";
import type { AskToolContext, AskToolResult } from "@/lib/ask/toolContract";
import type { AskDraftProposal, AskDraftStop } from "@/lib/ask/types";
import type { CityId } from "@/lib/cities";
import { readCommunityPricesWithStatus } from "@/lib/communityPriceStore";
import { isComparablePintServing } from "@/lib/comparablePint.mjs";
import type { ConciergeVenue } from "@/lib/concierge/rank";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { haversineKm } from "@/lib/haversine";
import { getNightArea, getNightAreasForCity } from "@/lib/nightAreas";
import { inferNightContext } from "@/lib/nightPlanning";
import { planAreaContains } from "@/lib/planAreaHours";
import { venueRequirementsInText } from "@/lib/concierge/requirements";
import { allowUnpricedPlanBeer, mixedPlanBeers, type PlanBeer } from "@/lib/planBeer.server";
import { planGeographyContains } from "@/lib/planGeography.server";
import { fitsPintCeiling } from "@/lib/planRouteEvidence";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { hasMealPriceConstraint, planPriceAmounts, planPriceLimits } from "@/lib/planPriceLimits";
import { pubStreetWalkKm } from "@/lib/pubWalkPairs.server";
import { readPublicPricePresence } from "@/lib/publicPricePresence.server";
import type { PublicPricePresence } from "@/lib/publicPricePresence";
import { walkMinutesFromKm } from "@/lib/walkMinutes";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";
import { withZoneEstimate } from "@/lib/zonePriceEstimate";

type StopPint = Pick<AskDraftStop, "priceGbp" | "priceKind" | "drink">;
type DraftContext = Pick<AskToolContext, "cityId" | "now">;

const NO_PINT: StopPint = { priceGbp: null, priceKind: null, drink: null };

function draftPrices(query: string): Pick<AskDraftProposal, "showPints" | "pintLimitGbp" | "routeBudgetPence"> {
  const amounts = planPriceAmounts(query);
  const { pintCeiling, routeBudgetPence } = planPriceLimits(query);
  if (!planUsesPintPrices(inferNightContext(query).context) || mixedPlanBeers(venueRequirementsInText(query))
    || amounts.some(({ drink }) => drink && !drink.supported)
    || (amounts.length > 0 && ((pintCeiling === null && routeBudgetPence === null) || hasMealPriceConstraint(query)))) return { showPints: false };
  return {
    ...(pintCeiling !== null ? { pintLimitGbp: pintCeiling } : {}),
    ...(routeBudgetPence !== null ? { routeBudgetPence } : {}),
  };
}

export function palDraftIntent(query: string, nearReader: boolean) {
  const intent = askIntent(query, nearReader);
  const prices = draftPrices(query);
  if (prices.showPints === false || prices.routeBudgetPence !== undefined || prices.pintLimitGbp !== undefined) {
    return { ...intent, maxPintPrice: prices.pintLimitGbp };
  }
  return intent;
}

/** Only offer named beers at stops the planner can keep in the requested area. */
export function draftBeerPubs(venues: ConciergeVenue[], named: PlanBeer | null, query: string, cityId: CityId): ConciergeVenue[] {
  if (!named) return venues;
  const { nightArea, areaFocus } = inferNightContext(query).context;
  const area = nightArea ? getNightArea(nightArea) : null;
  const { pintCeiling, routeBudgetPence } = planPriceLimits(query);
  const allowUnpriced = allowUnpricedPlanBeer(cityId, pintCeiling, routeBudgetPence);
  return venues.flatMap((venue): ConciergeVenue[] => {
    if (area && !planGeographyContains(area, areaFocus, venue)) return [];
    const price = named.prices.get(venue.id);
    if ((!price && !allowUnpriced) || !fitsPintCeiling(price, pintCeiling)) return [];
    return [{
      ...venue,
      cheapestPint: named.beer.label,
      cheapestPrice: price?.pence ? price.pence / 100 : null,
      measure: "pint",
      priceSource: price?.source?.label,
      priceObservedAt: price?.source?.observedAt ?? undefined,
      fairPint: undefined,
    }];
  });
}

async function stopPint(venue: ConciergeVenue, presence: PublicPricePresence, ctx: DraftContext): Promise<StopPint> {
  try {
    const [community, recorded] = await Promise.all([readCommunityPricesWithStatus(venue.id), palRecordedPint(venue)]);
    const [logged] = await palCommunityPrices(community.prices, recorded.recordedVenue, { pintOnly: true, cityId: ctx.cityId, now: ctx.now });
    if (logged) return { priceGbp: logged.priceGbp, priceKind: "recorded", drink: null };
    if (recorded.recordedPrice !== null) {
      if (recorded.recordedVenue === venue && !isComparablePintServing(venue)) return NO_PINT;
      return {
        priceGbp: recorded.recordedPrice,
        priceKind: "recorded",
        drink: recorded.drink && formatDrinkTagName(recorded.drink),
      };
    }
    if (presence !== "absent" || community.degraded || recorded.unavailable) return NO_PINT;
    const { estimate } = withZoneEstimate(recorded.bundle, venue.zone, await loadZonePintIndex());
    return estimate ? { priceGbp: estimate.priceGbp, priceKind: "estimate", drink: null } : NO_PINT;
  } catch {
    return NO_PINT;
  }
}

export async function draftStops(
  route: readonly { venue: ConciergeVenue; note: string }[],
  ctx: DraftContext,
  named: PlanBeer | null = null,
): Promise<AskDraftStop[]> {
  const presence = named ? null : await readPublicPricePresence(route.map(({ venue }) => venue.id));
  return Promise.all(route.map(async ({ venue, note }, index) => {
    const from = route[index - 1]?.venue;
    const pence = named?.prices.get(venue.id)?.pence;
    const pint: StopPint = named
      ? pence ? { priceGbp: pence / 100, priceKind: "recorded", drink: named.beer.label } : NO_PINT
      : await stopPint(venue, presence?.[venue.id] ?? "unknown", ctx);
    return {
      venueId: venue.id,
      name: venue.name,
      area: venue.area,
      note,
      ...pint,
      walkMinutes: from
        ? walkMinutesFromKm(pubStreetWalkKm(from.id, venue.id) ?? haversineKm([from.lng, from.lat], [venue.lng, venue.lat]))
        : null,
    };
  }));
}

/**
 * The Plan area that holds every stop, when the ask names none that Plan knows
 * ("Covent Garden"). Without it Plan would ask for an area and drop the draft.
 */
export function draftPlanArea(query: string, cityId: CityId, stops: readonly ConciergeVenue[], named: PlanBeer | null): { planArea?: string } {
  const requested = inferNightContext(query).context.nightArea;
  if (requested) return named ? { planArea: requested } : {};
  if (!stops[0]) return {};
  const [{ lat, lng }] = stops as [ConciergeVenue];
  const [area] = getNightAreasForCity(cityId)
    .filter((candidate) => stops.every((stop) => planAreaContains(candidate, stop)))
    .sort((left, right) => haversineKm([left.centre.lng, left.centre.lat], [lng, lat]) - haversineKm([right.centre.lng, right.centre.lat], [lng, lat]));
  return area ? { planArea: area.slug } : {};
}

/** Adds the stop facts to a drafted crawl. Without them the draft still opens in Plan. */
export async function withDraftStops(result: AskToolResult, ctx: AskToolContext, named: PlanBeer | null): Promise<AskToolResult> {
  const draft = result.proposals.find((proposal): proposal is AskDraftProposal => proposal.kind === "draft_plan");
  if (!draft) return result;
  try {
    const venues = new Map((await loadConciergeVenues(ctx.cityId)).map((venue) => [venue.id, venue]));
    const route = draft.stopIds.flatMap((id) => {
      const venue = venues.get(id);
      const note = result.cards.find((card) => card.venueId === id)?.note.replace(/^Stop \d+: (?:Listed pick(?: · |$))?/, "") ?? "";
      return venue ? [{ venue, note }] : [];
    });
    if (route.length !== draft.stopIds.length) return result;
    const full: AskDraftProposal = {
      ...draft,
      ...draftPrices(draft.query),
      stops: await draftStops(route, ctx, named),
      ...draftPlanArea(draft.query, ctx.cityId, route.map(({ venue }) => venue), named),
      ...(named ? { beerId: named.beer.id } : {}),
    };
    return { ...result, proposals: result.proposals.map((proposal) => (proposal === draft ? full : proposal)) };
  } catch {
    return result;
  }
}

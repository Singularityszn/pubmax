import "server-only";

// What the Pub Pal's draft says about each stop: the pint, and the walk to it.
// The figure is the one the pub's page shows. A stop whose prices could not
// all be read carries none, so a failed read never becomes an estimate.

import { palCommunityPrices, palRecordedPint } from "@/lib/ask/palCommunityPrices.server";
import type { AskToolContext, AskToolResult } from "@/lib/ask/toolContract";
import type { AskDraftProposal, AskDraftStop } from "@/lib/ask/types";
import type { CityId } from "@/lib/cities";
import { readCommunityPricesWithStatus } from "@/lib/communityPriceStore";
import { isComparablePintServing } from "@/lib/comparablePint.mjs";
import { extractExplicitBudget } from "@/lib/concierge/intentPolicy";
import type { ConciergeVenue } from "@/lib/concierge/rank";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { haversineKm } from "@/lib/haversine";
import { getNightAreasForCity } from "@/lib/nightAreas";
import { inferNightContext } from "@/lib/nightPlanning";
import { planAreaContains } from "@/lib/planAreaHours";
import { pubStreetWalkKm } from "@/lib/pubWalkPairs.server";
import { readPublicPricePresence } from "@/lib/publicPricePresence.server";
import type { PublicPricePresence } from "@/lib/publicPricePresence";
import { walkMinutesFromKm } from "@/lib/walkMinutes";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";
import { withZoneEstimate } from "@/lib/zonePriceEstimate";

type StopPint = Pick<AskDraftStop, "priceGbp" | "priceKind" | "drink">;
type DraftContext = Pick<AskToolContext, "cityId" | "now">;

const NO_PINT: StopPint = { priceGbp: null, priceKind: null, drink: null };
/** "£30 each" or "£60 in total" is a budget for the night, not for a pint. */
const NIGHT_BUDGET_RE = /\b(?:each|per\s+(?:person|head)|a\s+head|(?:in\s+)?total|altogether|all\s+in)\b/i;

/** The most the ask says it will pay for one pint. An inferred limit ("somewhere cheap") is never stated back. */
function askedPintLimit(query: string): number | undefined {
  return NIGHT_BUDGET_RE.test(query) ? undefined : extractExplicitBudget(query);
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
): Promise<AskDraftStop[]> {
  const presence = await readPublicPricePresence(route.map(({ venue }) => venue.id));
  return Promise.all(route.map(async ({ venue, note }, index) => {
    const from = route[index - 1]?.venue;
    return {
      venueId: venue.id,
      name: venue.name,
      area: venue.area,
      note,
      ...await stopPint(venue, presence[venue.id] ?? "unknown", ctx),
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
export function draftPlanArea(query: string, cityId: CityId, stops: readonly ConciergeVenue[]): { planArea?: string } {
  if (inferNightContext(query).context.nightArea || !stops[0]) return {};
  const [{ lat, lng }] = stops as [ConciergeVenue];
  const [area] = getNightAreasForCity(cityId)
    .filter((candidate) => stops.every((stop) => planAreaContains(candidate, stop)))
    .sort((left, right) => haversineKm([left.centre.lng, left.centre.lat], [lng, lat]) - haversineKm([right.centre.lng, right.centre.lat], [lng, lat]));
  return area ? { planArea: area.slug } : {};
}

/** Adds the stop facts to a drafted crawl. Without them the draft still opens in Plan. */
export async function withDraftStops(result: AskToolResult, ctx: AskToolContext): Promise<AskToolResult> {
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
    const pintLimitGbp = askedPintLimit(draft.query);
    const full: AskDraftProposal = { ...draft, stops: await draftStops(route, ctx), ...draftPlanArea(draft.query, ctx.cityId, route.map(({ venue }) => venue)), ...(pintLimitGbp !== undefined ? { pintLimitGbp } : {}) };
    return { ...result, proposals: result.proposals.map((proposal) => (proposal === draft ? full : proposal)) };
  } catch {
    return result;
  }
}

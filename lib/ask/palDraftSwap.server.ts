import "server-only";

// One stop of a Pub Pal draft, swapped for another listed pub. The other stops
// keep their ids and order, the new route passes the draft's own walking rule,
// and no model takes part.

import { withinPlace } from "@/lib/ask/nearestPicks";
import { CHOOSE_ONE_BEER, mixedPlanBeers, planBeerPrices } from "@/lib/planBeer.server";
import { draftBeerPubs, draftPlanArea, draftStops, palDraftIntent } from "@/lib/ask/palDraftStops.server";
import { needsReaderPlace, READER_PLACE_UNKNOWN } from "@/lib/ask/readerPlace";
import { requirementContext } from "@/lib/ask/requirementContext.server";
import { rankedNote, requirementNote } from "@/lib/ask/tools";
import type { AskToolContext } from "@/lib/ask/toolContract";
import type { AskDraftProposal, AskDraftRoute } from "@/lib/ask/types";
import { crawlArea } from "@/lib/concierge/areaCircle";
import { rankConciergeVenues, type ConciergeVenue } from "@/lib/concierge/rank";
import { requirementProofs, venueRequirementsInText, type RequirementProof } from "@/lib/concierge/requirements";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import type { PalDraftSwapRequest } from "@/lib/palDraft";
import { straightLineWalkableKm } from "@/lib/planRouteOptimizer";
import { isNonPublicVenue } from "@/lib/venueKindFilters";

export async function swapDraftStop(
  { stopIds, stopIndex, avoidIds }: PalDraftSwapRequest,
  ctx: AskToolContext,
): Promise<{ answer: string; proposals: AskDraftProposal[] }> {
  const venues = await loadConciergeVenues(ctx.cityId);
  const byId = new Map(venues.map((venue) => [venue.id, venue]));
  const route = stopIds.flatMap((id) => byId.get(id) ?? []);
  if (route.length !== stopIds.length) {
    return { answer: "A pub in this draft is no longer listed. Ask me for a new one.", proposals: [] };
  }
  const asksNearReader = needsReaderPlace(ctx.query);
  const reader = asksNearReader ? ctx.nearReader : undefined;
  if (asksNearReader && !reader) return { answer: READER_PLACE_UNKNOWN, proposals: [] };
  const intent = palDraftIntent(ctx.query, Boolean(reader));
  const requirements = venueRequirementsInText(ctx.query);
  if (mixedPlanBeers(requirements)) return { answer: CHOOSE_ONE_BEER, proposals: [] };
  const named = await planBeerPrices(requirements, ctx.cityId, ctx.now);
  const context = await requirementContext(requirements, ctx, ctx.query, named);
  const proofs = new Map<string, RequirementProof[]>();
  const taken = new Set([...stopIds, ...avoidIds]);
  const withStop = (venue: ConciergeVenue) => route.map((stop, index) => (index === stopIndex ? venue : stop));
  const matches = venues.filter((venue) => {
    if (taken.has(venue.id) || isNonPublicVenue(venue) || straightLineWalkableKm(withStop(venue)) === null) return false;
    if (reader && !withinPlace(reader, venue)) return false;
    const proof = requirementProofs(venue, requirements, context);
    if (proof) proofs.set(venue.id, proof);
    return proof !== null;
  });
  const candidates = draftBeerPubs(matches, named, ctx.query, ctx.cityId);
  const noteFor = (row: { venue: ConciergeVenue; reasons: string[]; nearAreaNote?: string }) => requirements.length
    ? requirementNote(row, requirements, proofs.get(row.venue.id) ?? [], context.now)
    : rankedNote(row);
  const area = reader ? { intent, areaCircle: undefined } : crawlArea(ctx.cityId, intent, ctx.query, venues);
  const [pick] = rankConciergeVenues(candidates, area.intent, { limit: 1, areaCircle: area.areaCircle, now: ctx.now });
  const out = route[stopIndex]!;
  if (!pick) {
    return { answer: `No other pub fits that walk, so ${out.name} stays.`, proposals: [] };
  }
  const next = withStop(pick.venue);
  const swapped: AskDraftRoute = {
    stopIds: next.map((venue) => venue.id),
    stopNames: next.map((venue) => venue.name),
    ...draftPlanArea(ctx.query, ctx.cityId, next, named),
    // Only the new stop has a new reason. The browser keeps the notes of the others.
    stops: await draftStops(next.map((venue) => ({ venue, note: venue === pick.venue ? noteFor(pick) : "" })), ctx, named),
  };
  return {
    answer: `Swapped ${out.name} for ${pick.venue.name}. The other stops stay the same.`,
    proposals: [{ id: `plan:${swapped.stopIds.join("-")}`.slice(0, 80), kind: "draft_plan", label: "Open in Plan", query: ctx.query, ...swapped }],
  };
}

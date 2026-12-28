import "server-only";
import { roundPintLimit } from "@/lib/concierge/intentPolicy";
import type { ConciergeIntent, ConciergeVenue } from "@/lib/concierge/rank";
import { venueRequirementsInText } from "@/lib/concierge/requirements";
import { roundClarification } from "@/lib/concierge/roundBudget";
import { planBeerPrices } from "@/lib/planBeer.server";
import { draftBeerPubs } from "./palDraftStops.server";
import { namedPintSearch } from "./pintDiscovery";
import type { AskToolContext } from "./toolContract";

export async function searchPints(available: ConciergeVenue[], query: string, intent: ConciergeIntent, ctx: AskToolContext) {
  const requirements = venueRequirementsInText(query);
  const named = namedPintSearch(query) ? await planBeerPrices(requirements, ctx.cityId, ctx.now) : null;
  const ceiling = named && !intent.round ? roundPintLimit(query) ?? intent.maxPintPrice : intent.maxPintPrice;
  const venues = draftBeerPubs(available, named, query, ctx.cityId);
  const clarify = roundClarification(intent.round, query, requirements.some((item) => item.kind === "drink"), named?.beer.label);
  const byPrice = Boolean(named && /\bcheapest\b/i.test(query));
  return { named, ceiling, venues, requirements, clarify, byPrice };
}

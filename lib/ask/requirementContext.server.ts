import "server-only";

import type { AskToolContext } from "@/lib/ask/toolContract";
import {
  venuePricedDrinks,
  venueQuizListings,
  type PricedDrink,
  type RequirementContext,
  type VenueRequirement,
} from "@/lib/concierge/requirements";
import { detectWhatsOnIntent, rowsForWhatsOnQuery, whenPhrase, type WhatsOnQuery } from "@/lib/concierge/whatsOn";
import type { PlanBeer } from "@/lib/planBeer.server";
import { loadWebsiteAmenitiesByVenue } from "@/lib/pubWebsiteAmenityEvidence.server";
import { getPricedVenues } from "@/lib/venuePriceIndex";
import { loadWhatsOn, type FetchLive } from "@/lib/whatsOnStore";

const NO_LIVE_LISTINGS: FetchLive = async () => ({ rows: [], sourceObservedAt: null });

async function quizListings(time: WhatsOnQuery | null, now: number) {
  const { rows, readStatus } = await loadWhatsOn(
    { kind: "quiz", ...(time?.window === "tonight" ? { window: "tonight" as const } : {}) },
    { now, fetchLive: NO_LIVE_LISTINGS },
  );
  if (readStatus === "degraded") return null;
  return venueQuizListings(time ? rowsForWhatsOnQuery(rows, { ...time, area: undefined }, now) : rows, now);
}

function listedPlanDrinks(named: PlanBeer): Map<string, PricedDrink[]> {
  const drinks = new Map<string, PricedDrink[]>();
  for (const [id, price] of named.prices) {
    const { source } = price;
    if (source?.observedAt && price.pence !== null) {
      drinks.set(id, [{ name: named.beer.label, source: source.label, observedAt: source.observedAt }]);
    }
  }
  return drinks;
}

export async function requirementContext(
  requirements: readonly VenueRequirement[],
  ctx: AskToolContext,
  query: string,
  named?: PlanBeer | null,
): Promise<RequirementContext> {
  const now = ctx.now ?? Date.now();
  const asks = (kind: VenueRequirement["kind"]) => requirements.some((requirement) => requirement.kind === kind);
  const quizTime = asks("quiz") ? detectWhatsOnIntent(query) : null;
  const [quizEvidence, pricedDrinks, websiteAmenities] = await Promise.all([
    asks("quiz") ? quizListings(quizTime, now).catch(() => null) : new Map(),
    asks("drink") && ctx.cityId === "london"
      ? named
        ? listedPlanDrinks(named)
        : getPricedVenues().then((venues) => venuePricedDrinks(venues, now), () => null)
      : asks("drink") ? null : new Map(),
    (asks("darts") || asks("pool")) && ctx.cityId === "london"
      ? loadWebsiteAmenitiesByVenue().catch(() => null)
      : asks("darts") || asks("pool") ? null : new Map(),
  ]);
  return { now, quizWhen: quizTime ? whenPhrase(quizTime, now) : "", quizListings: quizEvidence, pricedDrinks, websiteAmenities };
}

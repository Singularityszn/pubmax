import "server-only";

import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { DEFAULT_CITY_ID } from "@/lib/cities";
import { comparablePint, isComparablePintServing } from "@/lib/comparablePint.mjs";
import { rankConciergeVenues } from "@/lib/concierge/rank";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { tryGetNightArea } from "@/lib/nightAreas";
import { planAreaContains } from "@/lib/planAreaHours";
import { PLAN_SHORTLIST_MOODS, type ShortlistOption } from "@/lib/planShortlist";
import { parseComparisonVenueIds } from "@/lib/pubComparison";
import { lookupVenueDetail } from "@/lib/venueDetailIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { venueListedPint } from "@/lib/venueListedPint";

import { matchScreenings } from "@/lib/sport/matchDay.server";

type ShortlistFilters = {
  fixture: string | null;
  area: NonNullable<ReturnType<typeof tryGetNightArea>>;
  mood: (typeof PLAN_SHORTLIST_MOODS)[number];
  pintLimit: number | null;
  anchor: string | null;
};

export function shortlistFilters(values: URLSearchParams): ShortlistFilters | null {
  const area = tryGetNightArea(values.get("area"));
  if (!area || area.cityId !== DEFAULT_CITY_ID) return null;
  const mood = PLAN_SHORTLIST_MOODS.find((value) => value === values.get("mood")) ?? "balanced";
  const price = values.get("pintLimit");
  const pintLimit = price ? Number(price) : null;
  if (pintLimit !== null && (!/^\d+(?:\.\d{1,2})?$/.test(price!) || pintLimit <= 0 || pintLimit > 100)) return null;
  const anchor = values.get("anchor");
  const fixture = values.get("fixture");
  if (fixture !== null && !/^[a-f0-9]{64}$/.test(fixture)) return null;
  return { area, fixture, mood, pintLimit, anchor: anchor && anchor.length <= 120 ? canonicalBundledVenueId(anchor) : null };
}

export function comparisonShortlistIds(value: unknown): string[] | null {
  const ids = parseComparisonVenueIds(value);
  return ids && ids.length >= 2 ? ids : null;
}

export async function comparisonShortlistCandidates(ids: string[]): Promise<ShortlistOption[]> {
  const venues = (await loadConciergeVenues(DEFAULT_CITY_ID)).filter((venue) => !venue.promoted && isPublicRankablePub(venue));
  const selected = ids.flatMap((id) => {
    const venue = venues.find((item) => item.id === id);
    return venue ? [{ venue, reasons: ["From your pub comparison"] }] : [];
  });
  return shortlistOptions(selected);
}

async function shortlistOptions(ranked: { venue: Awaited<ReturnType<typeof loadConciergeVenues>>[number]; reasons: string[] }[]): Promise<ShortlistOption[]> {
  return Promise.all(ranked.map(async ({ venue, reasons }) => {
    const detail = await lookupVenueDetail(venue.id);
    const price = detail.status === "found" ? venueListedPint(detail.venue) : null;
    const listedPint = price?.publisher
      && price.priceGbp === comparablePint(venue)
      && isComparablePintServing({ cheapestPint: price.pintName ?? undefined }) ? price : null;
    return { venueId: venue.id, venueName: venue.name, lat: venue.lat, lng: venue.lng, listedPint, reasons };
  }));
}

export async function shortlistCandidates({ area, mood, pintLimit, anchor, fixture }: ShortlistFilters): Promise<ShortlistOption[]> {
  const now = Date.now();
  const match = fixture ? await matchScreenings(fixture) : null;
  if (match && !match.confirmations.size) return [];
  const venues = (await loadConciergeVenues(DEFAULT_CITY_ID)).filter((venue) => !venue.promoted && isPublicRankablePub(venue));
  const pinned = match ? undefined : venues.find((venue) => venue.id === anchor);
  const local = venues.filter((venue) => planAreaContains(area, venue) && venue.id !== pinned?.id && (!match || match.confirmations.has(venue.id)));
  const rank = (pool: typeof venues) => rankConciergeVenues(pool, {
    mood: [mood], groupSize: 1, ...(pintLimit === null ? {} : { maxPintPrice: pintLimit }),
  }, { limit: 6, now });
  const ranked = [...(pinned ? rank([pinned]) : []), ...rank(local)].slice(0, 6);

  const options = await shortlistOptions(ranked);
  return options.map((option) => {
    const { venueId, listedPint, reasons } = option;
    return {
      ...option,
      ...(match?.fixture ? { screening: { fixture: match.fixture, confirmedAt: match.confirmations.get(venueId)! } } : {}),
      reasons: [
        venueId === pinned?.id ? "Starting pub" : `In the ${area.name} search area`,
        ...reasons.filter((reason) => !reason.includes("within budget")),
        ...(pintLimit === null ? [] : [
          !listedPint ? "No current listed pint to check against the limit"
            : listedPint.priceGbp <= pintLimit ? "Listed pint meets the per-pint limit"
            : "Listed pint exceeds the per-pint limit",
        ]),
      ],
    };
  });
}

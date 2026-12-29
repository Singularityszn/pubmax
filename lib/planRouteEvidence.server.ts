import "server-only";

import { datedHoursForPub } from "@/lib/wetherspoonsHours";
import { fairPintEvidence } from "@/lib/fairPintPricing";
import {
  type AccessEvidenceSource,
  type PlanAccessEvidence,
  type PlanOpeningSchedule,
  type PlanPriceEvidence,
} from "@/lib/planRouteEvidence";
import { getCity, type CityId } from "@/lib/cities";
import type { CommunityPrice } from "@/lib/communityPrice";
import { reportedPintEvidence } from "@/lib/reportedPintEvidence.server";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { applyListedPint } from "@/lib/slimListedPints";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { hasPintPriceSemantics } from "@/lib/venues";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isVerifiedClosedCuratedVenue } from "@/lib/verifiedClosedPubs";
import { getVenueAccessibility } from "@/lib/venueAccessibilitySeeds";
import { displayVenueName } from "@/lib/venueDisplay";
import {
  loadWetherspoonsDirectoryPubs,
  wetherspoonsDirectoryMatcher,
} from "@/lib/wetherspoonsMatch.server";

type EvidenceVenue = { id: string; name: string; area: string; lat: number; lng: number };

export async function planPriceEvidenceForVenues(
  venues: readonly EvidenceVenue[],
  now: number,
  live?: { cityId: CityId; rows: ReadonlyMap<string, readonly CommunityPrice[]> },
): Promise<Map<string, PlanPriceEvidence>> {
  const city = getCity(live?.cityId ?? "london");
  const [index, reportedPint, bundle] = await Promise.all([
    readCityVenueIndex(city),
    live ? reportedPintEvidence(venues.map(({ id }) => id), now, live.rows) : null,
    city.id === "london" ? null : ukPriceBundleReader(),
  ]);
  return new Map(venues.map(({ id }) => {
    const pin = isVerifiedClosedCuratedVenue(id) ? undefined : index?.get(id)?.slimVenue;
    if (!pin || pin.anchorLabel || !hasPintPriceSemantics(pin)) return [id, fairPintEvidence(undefined, now)];
    const reported = reportedPint?.(pin);
    if (reported) return [id, reported];
    if (bundle?.status === "ready" && !pin.fairPint) {
      const priced = { ...pin };
      const { listed } = runtimeBundlePricesForCategory(bundle.rowsFor(id), "beer", now);
      if (applyListedPint(priced, listed, now)) return [id, fairPintEvidence(priced, now)];
    }
    return [id, fairPintEvidence(pin, now)];
  }));
}

// Keyed like lib/venueAccessibilitySeeds.ts: the name with its operator suffix
// dropped, so the dataset's spelling and the reader-facing one both land here.
const ACCESS_SOURCES: Record<string, Partial<Record<"stepFree" | "accessibleToilet", AccessEvidenceSource>>> = {
  "the ice wharf": {
    stepFree: { label: "J D Wetherspoon: The Ice Wharf", url: "https://www.jdwetherspoon.com/pubs/the-ice-wharf-camden/", observedAt: null },
  },
  "the coronet": {
    stepFree: { label: "AccessAble: The Coronet", url: "https://www.accessable.co.uk/islington-council/access-guides/the-coronet", observedAt: null },
    accessibleToilet: { label: "AccessAble: The Coronet", url: "https://www.accessable.co.uk/islington-council/access-guides/the-coronet", observedAt: null },
  },
  "the crosse keys": {
    accessibleToilet: { label: "CAMRA: The Crosse Keys", url: "https://camra.org.uk/pubs/crosse-keys-london-156614", observedAt: null },
  },
  "the brockley barge": {
    accessibleToilet: { label: "AccessAble: The Brockley Barge", url: "https://www.accessable.co.uk/london-borough-of-lewisham/access-guides/the-brockley-barge-jd-wetherspoon", observedAt: null },
  },
};

export function planAccessEvidenceForVenue(venue: EvidenceVenue): PlanAccessEvidence {
  const facts = getVenueAccessibility(venue.name, venue.area);
  const sources = ACCESS_SOURCES[displayVenueName(venue.name).trim().toLocaleLowerCase("en-GB")] ?? {};
  return {
    ...(facts?.stepFree === true && sources.stepFree
      ? { stepFree: { confirmed: true as const, source: sources.stepFree } }
      : {}),
    ...(facts?.accessibleToilet === true && sources.accessibleToilet
      ? { accessibleToilet: { confirmed: true as const, source: sources.accessibleToilet } }
      : {}),
    // Deliberately no seating/lowNoise projection: seated service and a prose
    // quiet-hours note do not answer those intake questions.
  };
}

export async function planOpeningSchedulesForVenues(
  venues: readonly EvidenceVenue[],
): Promise<Map<string, PlanOpeningSchedule | null>> {
  const matchDirectoryPub = wetherspoonsDirectoryMatcher(await loadWetherspoonsDirectoryPubs());
  return new Map(venues.map((venue) => {
    const match = matchDirectoryPub(venue);
    if (
      !match
      || typeof match.observedAt !== "string"
      || !Number.isFinite(Date.parse(match.observedAt))
      || !match.source
      || typeof match.source.url !== "string"
      || typeof match.source.label !== "string"
    ) return [venue.id, null];
    return [venue.id, {
      venueListedOpen: !Array.isArray(match.statuses) || match.statuses.length === 0 || match.statuses.includes("Open"),
      datedHours: datedHoursForPub(match),
      ranges: (match.regularOpeningTimes ?? []).flatMap((row) =>
        typeof row.day_of_the_week === "string"
        && typeof row.opening_time === "string"
        && typeof row.closing_time === "string"
          ? [{ weekday: row.day_of_the_week, startsAt: row.opening_time, endsAt: row.closing_time }]
          : []),
      source: {
        label: match.source.label,
        url: match.source.url,
        observedAt: new Date(Date.parse(match.observedAt)).toISOString(),
      },
    }];
  }));
}

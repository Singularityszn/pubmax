import "server-only";

import { fairPintEvidence } from "@/lib/fairPintPricing";
import {
  buildPriceEvidence,
  type AccessEvidenceSource,
  type PlanAccessEvidence,
  type PlanOpeningSchedule,
  type PlanPriceEvidence,
} from "@/lib/planRouteEvidence";
import { getCity, type CityId } from "@/lib/cities";
import { canReplaceEstimate, type CommunityPrice } from "@/lib/communityPrice";
import { mapPaintedPint } from "@/lib/overviewDisplayablePint";
import { pintTrustFor, pintTrustSignalFields } from "@/lib/pintTrust";
import { publicPricedDropsByVenue } from "@/lib/publicPintDropPrices.server";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { hasPintPriceSemantics } from "@/lib/venues";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isVerifiedClosedCuratedVenue } from "@/lib/verifiedClosedPubs";
import { getVenueAccessibility } from "@/lib/venueAccessibilitySeeds";
import { displayVenueName } from "@/lib/venueDisplay";
import {
  loadWetherspoonsDirectoryPubs,
  matchWetherspoonsDirectoryPub,
} from "@/lib/wetherspoonsMatch.server";

type EvidenceVenue = { id: string; name: string; area: string; lat: number; lng: number };

export async function planPriceEvidenceForVenues(
  venues: readonly EvidenceVenue[],
  now: number,
  live?: { cityId: CityId; rows: ReadonlyMap<string, readonly CommunityPrice[]> },
): Promise<Map<string, PlanPriceEvidence>> {
  const [index, drops, zoneIndex] = await Promise.all([
    readCityVenueIndex(getCity(live?.cityId ?? "london")),
    live ? publicPricedDropsByVenue(venues.map(({ id }) => id)).catch(() => null) : null,
    live?.cityId === "london" ? loadZonePintIndex() : null,
  ]);
  return new Map(venues.map(({ id }) => {
    const pin = isVerifiedClosedCuratedVenue(id) ? undefined : index?.get(id)?.slimVenue;
    if (!pin || pin.anchorLabel || !hasPintPriceSemantics(pin)) return [id, fairPintEvidence(undefined, now)];
    const listed = fairPintEvidence(pin, now);
    if (!live) return [id, listed];
    const trust = pintTrustSignalFields(pintTrustFor(drops?.get(id) ?? [], now));
    const report = mapPaintedPint({
      latestContributorPrice: trust.latestContributorPrice,
      latestPintDropAt: trust.latestContributorAt,
      communityRows: live.rows.get(id),
      replacesEstimate: canReplaceEstimate(pin, trust.latestContributorPrice, zoneIndex),
      now,
    });
    if (!report || report.observedAt === null) return [id, listed];
    return [id, buildPriceEvidence({
      pence: Math.round(report.priceGbp * 100),
      label: "PUBMAXX reported pint",
      url: new URL(venueMapUrl(id), PRODUCTION_SITE_ORIGIN).href,
      observedAt: new Date(report.observedAt).toISOString(),
      now,
    })];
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
  const rows = await loadWetherspoonsDirectoryPubs();
  return new Map(venues.map((venue) => {
    const match = matchWetherspoonsDirectoryPub(
      { name: venue.name, lat: venue.lat, lng: venue.lng },
      rows,
    );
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

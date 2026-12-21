import "server-only";

import { canReplaceEstimate, type CommunityPrice, type RecordedPriceFields } from "@/lib/communityPrice";
import { usesLondonPriceIndex } from "@/lib/cityVenueIds";
import { mapPaintedPint, REPORTED_PINT_LABEL } from "@/lib/overviewDisplayablePint";
import { pintTrustFor, pintTrustSignalFields } from "@/lib/pintTrust";
import { publicPricedDropsByVenue } from "@/lib/publicPintDropPrices.server";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { readCommunityPriceCategoryIndex } from "@/lib/communityPriceStore";
import { buildPriceEvidence, type PlanPriceEvidence } from "@/lib/planRouteEvidence";
import { hasPintPriceSemantics, type Venue } from "@/lib/venues";

type PintVenue = RecordedPriceFields & Pick<Venue, "kind" | "anchorLabel" | "legacyOsmBar">;

async function beerReports(ids: readonly string[], now: number) {
  const index = await readCommunityPriceCategoryIndex(["beer"], now);
  const requested = new Set(ids);
  return new Map(index.prices.filter((row) => requested.has(row.venueId)).map((row) => [row.venueId, [row]]));
}

export async function reportedPintEvidence(
  ids: readonly string[],
  now: number,
  rows?: ReadonlyMap<string, readonly CommunityPrice[]>,
) {
  const [drops, zoneIndex, reports] = await Promise.all([
    publicPricedDropsByVenue(ids).catch(() => null),
    ids.some(usesLondonPriceIndex) ? loadZonePintIndex() : null,
    rows ?? beerReports(ids, now),
  ]);
  return (pin: PintVenue): PlanPriceEvidence | null => {
    if (pin.anchorLabel || !hasPintPriceSemantics(pin)) return null;
    const trust = pintTrustSignalFields(pintTrustFor(drops?.get(pin.id) ?? [], now));
    const report = mapPaintedPint({
      latestContributorPrice: trust.latestContributorPrice,
      latestPintDropAt: trust.latestContributorAt,
      communityRows: reports.get(pin.id),
      replacesEstimate: canReplaceEstimate(pin, trust.latestContributorPrice, usesLondonPriceIndex(pin.id) ? zoneIndex : null),
      now,
    });
    if (!report || report.observedAt === null) return null;
    return buildPriceEvidence({
      pence: Math.round(report.priceGbp * 100),
      label: REPORTED_PINT_LABEL,
      url: new URL(venueMapUrl(pin.id), PRODUCTION_SITE_ORIGIN).href,
      observedAt: new Date(report.observedAt).toISOString(),
      now,
    });
  };
}

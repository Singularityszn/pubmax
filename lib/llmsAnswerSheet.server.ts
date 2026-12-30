import "server-only";

import { getBoroughSummaries } from "@/lib/boroughIndex.server";
import { canonicalBorough } from "@/lib/boroughs";
import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { loadDrinkBrandLanding } from "@/lib/drinkBrandLanding.server";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { answerSheetText, type AnswerSheetInput } from "@/lib/llmsAnswerSheet";
import { loadLondonDrinkExamples } from "@/lib/londonDrinkExamples.server";
import { listedPriceCohortPrices } from "@/lib/pricedPubCount";
import { loadPricedPubCount } from "@/lib/pricedPubCount.server";
import { averagePriceGbp } from "@/lib/pintSavings";
import { buildLeagueTable, indexSummary } from "@/lib/pintIndex";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { loadPublicPintIndexSnapshotOrThrow } from "@/lib/publicPintIndexSnapshot.server";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";

/** The answer sheet, read from the shipped data. Throws on an empty dataset so a cache keeps its last good copy. */
export async function loadLlmsAnswerSheet(now: Date = new Date()): Promise<string> {
  const [venues, boroughs, guinness, zones, priced, snapshot] = await Promise.all([
    loadPintPriceLandingVenuesOrThrow(),
    getBoroughSummaries(),
    loadDrinkBrandLanding("guinness"),
    loadZonePintIndex(),
    loadPricedPubCount().catch(() => null),
    loadPublicPintIndexSnapshotOrThrow(),
  ]);

  const first = guinness?.rows[0];
  const cohort = listedPriceCohortPrices(venues);
  const publicPints = venues
    .filter((venue) => canonicalBorough(venue) && isPublicRankablePub(venue) && !isVerifiedClosedVenue(venue.id))
    .map((venue) => comparableVenuePint(venue, null, false, now.getTime()))
    .filter((price) => price !== null);
  const { averageGbp, pubCount } = indexSummary(buildLeagueTable(snapshot));
  const input: AnswerSheetInput = {
    generatedAt: now,
    pricedPubs: priced && priced.status !== "degraded" ? priced.count : null,
    london: {
      index: { averageGbp, pubCount, window: snapshot.observationWindow },
      averageGbp: averagePriceGbp(cohort),
      cohort: cohort.length,
      publicPubs: publicPints.length,
      underFive: publicPints.filter((price) => price < 5).length,
    },
    zones: (zones?.rows ?? []).flatMap((row) =>
      row.enough && row.medianGbp !== null
        ? [{ zone: row.zone, medianGbp: row.medianGbp, pricedCount: row.pricedCount }]
        : [],
    ),
    boroughs: boroughs.map((row) => ({
      name: row.name,
      cheapest: row.cheapestPint && row.cheapestGbp !== null
        ? {
            venueId: row.cheapestPint.venueId,
            venueName: row.cheapestPint.venueName,
            drink: row.cheapestPint.evidence.drinkLabel,
            priceGbp: row.cheapestGbp,
            observedAt: row.cheapestPint.evidence.observedAt,
          }
        : null,
    })),
    guinness: first ? {
      venueId: first.venueId,
      venueName: first.venueName,
      drink: first.pintName ? formatDrinkTagName(first.pintName) : null,
      priceGbp: first.priceGbp,
      observedAt: first.observedAt ?? null,
    } : null,
    example: (await loadLondonDrinkExamples(now.getTime()))[0] ?? null,
  };
  return answerSheetText(input);
}

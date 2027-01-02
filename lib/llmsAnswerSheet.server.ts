import "server-only";

import { areaCanonicalRoute, areaLandingRoute } from "@/lib/areaLanding";
import { loadAreaLandings } from "@/lib/areaLanding.server";
import { getBoroughSummaries } from "@/lib/boroughIndex.server";
import { canonicalBorough } from "@/lib/boroughs";
import { getCity } from "@/lib/cities";
import { cityDrinkLandingRoute, cityLandingRoute } from "@/lib/cityPintLanding";
import { loadCityPages } from "@/lib/cityPintLanding.server";
import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { loadDrinkBrandLandings } from "@/lib/drinkBrandLanding.server";
import { drinkCategoryRoute } from "@/lib/drinkCategoryLanding";
import { loadDrinkCategoryLandings } from "@/lib/drinkCategoryLanding.server";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { answerSheetText, type AnswerSheetInput, type SheetPint } from "@/lib/llmsAnswerSheet";
import { loadLondonDrinkExamples } from "@/lib/londonDrinkExamples.server";
import type { PricedLandingRow } from "@/lib/pricedLanding";
import { listedPriceCohortPrices } from "@/lib/pricedPubCount";
import { loadPricedPubCount } from "@/lib/pricedPubCount.server";
import { averagePriceGbp } from "@/lib/pintSavings";
import { buildLeagueTable, indexSummary } from "@/lib/pintIndex";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { loadPublicPintIndexSnapshotOrThrow } from "@/lib/publicPintIndexSnapshot.server";
import { REGIONAL_PRICE_WINDOW_DAYS } from "@/lib/regionalPriceWindow";
import { loadRegionalPubPints } from "@/lib/regionalPubPints.server";
import { loadTownPages } from "@/lib/ukTownPints.server";
import { stationListedPints } from "@/lib/stationListedPints.server";
import { stationFromSlug, stationSlug } from "@/lib/stationPages";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";

// The stations people name when they ask where to drink near a terminus or a
// night-out hub. Each one has its own /stations page.
const MAJOR_STATIONS = [
  "Kings Cross St. Pancras",
  "London Bridge",
  "Liverpool Street",
  "Waterloo",
  "Victoria",
  "Paddington",
  "Euston",
  "Charing Cross",
  "Bank",
  "Oxford Circus",
  "Tottenham Court Road",
  "Leicester Square",
  "Angel",
  "Camden Town",
  "Shoreditch High Street",
  "Brixton",
  "Clapham Junction",
  "Stratford",
  "Canary Wharf",
] as const;

function rowPint(row: PricedLandingRow): SheetPint {
  return {
    venueId: row.venueId,
    venueName: row.venueName,
    drink: row.pintName ? formatDrinkTagName(row.pintName) : null,
    priceGbp: row.priceGbp,
    observedAt: row.observedAt ?? null,
    ...(row.nearbyArea ? { nearArea: row.nearbyArea } : {}),
  };
}

/** The answer sheet, read from the shipped data. Throws on an empty dataset so a cache keeps its last good copy. */
export async function loadLlmsAnswerSheet(now: Date = new Date()): Promise<string> {
  const [venues, index, boroughs, areas, drinks, otherDrinks, zones, priced, regions, cityPages, townPages, snapshot] = await Promise.all([
    loadPintPriceLandingVenuesOrThrow(),
    readCityVenueIndex(getCity("london")),
    getBoroughSummaries(),
    loadAreaLandings(),
    loadDrinkBrandLandings(),
    loadDrinkCategoryLandings(now.getTime()),
    loadZonePintIndex(),
    loadPricedPubCount().catch(() => null),
    loadRegionalPubPints({ now: now.getTime(), days: REGIONAL_PRICE_WINDOW_DAYS }),
    loadCityPages(now.getTime()).catch(() => null),
    loadTownPages(now.getTime()).catch(() => null),
    loadPublicPintIndexSnapshotOrThrow(),
  ]);

  const stations = (
    await Promise.all(
      MAJOR_STATIONS.map(async (name) => {
        const station = stationFromSlug(stationSlug(name));
        if (!station) return null;
        const first = (await stationListedPints(station, venues, index))[0];
        if (!first) return null;
        return {
          name: station.name,
          slug: stationSlug(station.name),
          zone: station.zone,
          cheapest: {
            venueId: first.venue.id,
            venueName: first.venue.name,
            drink: first.evidence?.drinkLabel ?? null,
            priceGbp: first.price,
            observedAt: first.evidence?.observedAt ?? null,
            distanceMetres: first.distanceMetres,
            walk: first.street,
          },
        };
      }),
    )
  ).filter((row) => row !== null);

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
      slug: row.slug,
      pubCount: row.pubCount,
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
    stations,
    areas: areas.filter((row) => areaCanonicalRoute(row) === areaLandingRoute(row.areaSlug)).map((row) => ({
      name: row.areaName,
      slug: row.areaSlug,
      pricedPubs: row.totalPricedVenues,
      cheapest: rowPint(row.rows[0]),
    })),
    drinks: drinks.map((row) => ({
      label: row.brandLabel,
      slug: row.slug,
      pricedPubs: row.totalPricedVenues,
      cheapest: rowPint(row.rows[0]),
    })),
    otherDrinks: otherDrinks.map((landing) => ({
      label: landing.page.label,
      path: drinkCategoryRoute(landing),
      pricedPubs: landing.totalPricedVenues,
      medianPence: landing.medianPence,
      cheapest: rowPint(landing.rows[0]),
    })),
    londonDrinks: await loadLondonDrinkExamples(now.getTime()),
    cities: (regions ?? []).flatMap((region) => {
      const first = [...region.pubs].sort((a, b) => a.priceGbp - b.priceGbp || a.name.localeCompare(b.name, "en-GB"))[0];
      if (!first) return [];
      return [{
        id: region.city,
        name: region.displayName,
        pricedPubs: region.pubs.length,
        averageGbp: averagePriceGbp(region.pubs.map((pub) => pub.priceGbp)),
        cheapest: {
          venueId: first.id,
          venueName: first.name,
          drink: first.pintName ? formatDrinkTagName(first.pintName) : null,
          priceGbp: first.priceGbp,
          observedAt: first.observedOn,
        },
        page: cityPages?.has(region.city) ? cityLandingRoute(region.city) : null,
      }];
    }),
    towns: [...(townPages?.values() ?? [])].map(({ town }) => ({
      name: town.areaName,
      pricedPubs: town.totalPricedVenues,
      averageGbp: town.averageGbp,
      cheapest: rowPint(town.rows[0]),
      page: cityLandingRoute(town.citySlug),
    })),
    cityBeers: [...(cityPages?.values() ?? []), ...(townPages?.values() ?? [])].flatMap(({ drinks: beers }) =>
      beers.map((beer) => ({
        city: beer.areaName,
        label: beer.brandLabel,
        path: cityDrinkLandingRoute(beer),
        pricedPubs: beer.totalPricedVenues,
        cheapest: rowPint(beer.rows[0]),
      })),
    ),
  };
  return answerSheetText(input);
}

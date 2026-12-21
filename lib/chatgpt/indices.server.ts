import "server-only";
import { canonicalBorough, LONDON_BOROUGHS } from "@/lib/boroughs";
import { loadDrinkBrandLanding } from "@/lib/drinkBrandLanding.server";
import { buildLeagueTable, indexSummary } from "@/lib/pintIndex";
import { averagePriceGbp } from "@/lib/pintSavings";
import { listedPriceCohortPrices } from "@/lib/pricedPubCount";
import { loadPublicPintIndexSnapshotOrThrow } from "@/lib/publicPintIndexSnapshot.server";
import { loadRegionalPubPints } from "@/lib/regionalPubPints.server";
import { readSpoonsValue } from "@/lib/spoonsValue.server";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";
import { london } from "./places.server";
import { site } from "./drinks.server";

export async function pintIndex() {
  const [snapshot, zones] = await Promise.all([loadPublicPintIndexSnapshotOrThrow(), loadZonePintIndex()]);
  if (!zones) throw new Error("No zone data");
  const rows = buildLeagueTable(snapshot);
  const published = rows.length > 0;
  const pubs = published ? [] : await london();
  const boroughs = published ? rows.map(({name, averageGbp, pubCount}) => ({name, averageGbp, pubCount}))
    : LONDON_BOROUGHS.flatMap(name => {
      const prices = listedPriceCohortPrices(pubs.filter(p => canonicalBorough(p) === name));
      const averageGbp = averagePriceGbp(prices);
      return averageGbp === null ? [] : [{ name, averageGbp, pubCount: prices.length }];
    }).sort((a,b) => a.averageGbp - b.averageGbp);
  return {
    url: site + "/pint-index", basis: published ? "Published league" : "Listed cheapest pints at public pubs. No published league yet.",
    averageGbp: published ? indexSummary(rows).averageGbp : averagePriceGbp(listedPriceCohortPrices(pubs)),
    observationWindow: snapshot.observationWindow, computedAt: published ? snapshot.generatedAt : new Date().toISOString(),
    boroughs, fareZones: zones.rows, zonesComputedAt: zones.computedAt,
  };
}

export async function drinkIndex(index: string) {
  switch (index) {
    case "guinness": {
      const data = await loadDrinkBrandLanding("guinness");
      return { url: site + "/drink/guinness", count: data?.totalPricedVenues ?? 0, sample: data?.sample ?? null,
        cheapest: data?.rows.slice(0, 5).map(({venueName, branchAddress, priceGbp, observedAt, venueId}) =>
          ({ venueName, branchAddress, priceGbp, observedAt, url: site + "/pubs/" + venueId })) ?? [] };
    }
    case "spoons": {
      const { pack, status } = await readSpoonsValue();
      const url = site + "/spoons-value";
      if (!pack?.rows.length) return { url, status };
      const costs = pack.rows.map(row => row.pence);
      return {
        url, status, publishedAt: pack.provenance.publishedAt, budgetPence: pack.budgetPence, venueCount: costs.length,
        basketPence: { minimum: Math.min(...costs), maximum: Math.max(...costs) },
        basis: "Historical totals for different baskets. Individual drink prices cannot be inferred.",
      };
    }
    case "regional": {
      const regions = await loadRegionalPubPints({ days: 30 });
      if (!regions) throw new Error("No regional data");
      return { url: site + "/pint-index", days: 30, regions: regions.map(({displayName, pubs}) => ({
        city: displayName, averageGbp: averagePriceGbp(pubs.map(p => p.priceGbp)), count: pubs.length,
        latest: pubs.map(p => p.observedOn).sort().at(-1) ?? null,
      })) };
    }
    default: return pintIndex();
  }
}

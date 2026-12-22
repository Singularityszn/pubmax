import "server-only";
import { canonicalBorough, LONDON_BOROUGHS } from "@/lib/boroughs";
import { loadDrinkBrandLanding } from "@/lib/drinkBrandLanding.server";
import { buildLeagueTable, indexSummary, latestPintIndexObservations, type PintIndexSnapshot } from "@/lib/pintIndex";
import { averagePriceGbp } from "@/lib/pintSavings";
import { listedPriceCohortPrices } from "@/lib/pricedPubCount";
import { loadPublicPintIndexSnapshotOrThrow } from "@/lib/publicPintIndexSnapshot.server";
import { loadRegionalPubPints } from "@/lib/regionalPubPints.server";
import { readSpoonsValue } from "@/lib/spoonsValue.server";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";
import { london } from "./places.server";
import { site } from "./drinks.server";

export const londonPintPage = {
  id: "london-pint-index",
  title: "London Pint Index | Average prices and the dearest recorded pint",
  url: site + "/pint-index",
};

export function asksForLondonIndex(query: string) {
  const question = query.toLowerCase().trim().replace(/[?!.]+$/, "").replace(/\s+/g, " ")
    .replace(/^(?:(?:where|what|which)(?:['’]s| is| are)|(?:show|find)(?: me)?) /, "")
    .replace(/^the /, "").replace(/,? (?:uk|united kingdom)$/, "");
  if (/^(?:london pint index|(?:average )?pint prices? by london borough)$/.test(question)) return true;
  if (/^(?:which|what) london borough has the (?:highest|lowest) average pint price$/.test(question)) return true;
  const subject = /^(?:greater )?london(?:['’]s)? (.+)$/.exec(question)?.[1]
    ?? /^(.+?) (?:in|across) (?:greater )?london$/.exec(question)?.[1];
  if (!subject) return false;
  return /^(?:most expensive|expensive|priciest|dearest|highest[- ]priced) (?:pubs?|pints?(?: of beer)?)$/.test(subject)
    || /^(?:(?:highest |lowest )?average pint prices?|how much is (?:a|the average) pint|pint prices? by borough)$/.test(subject);
}

function publishedPints(snapshot: PintIndexSnapshot) {
  const rows = buildLeagueTable(snapshot);
  const { averageGbp, pubCount, dearestPint, dearestBorough } = indexSummary(rows);
  if (!dearestPint || !dearestBorough) return null;
  const latest = latestPintIndexObservations(snapshot.observations);
  const high = latest.find(row => row.boroughCode === dearestPint.slug &&
    row.pubName === dearestPint.maxPubName && row.pricePence === Math.round(dearestPint.maxGbp * 100));
  if (!high) throw new Error("Missing pint observation");
  const boroughs = rows.map(({name, averageGbp, pubCount}) => ({name, averageGbp, pubCount}));
  return {
    url: londonPintPage.url, basis: "Published league", averageGbp, pubCount, boroughs,
    method: "Each venue contributes the pint price it shows on the PUBMAXX map, or its latest recorded pint if the map has none. The comparison excludes estimates and covers pints only.",
    observationWindow: snapshot.observationWindow, computedAt: snapshot.generatedAt,
    highestRecordedPint: {
      name: high.pubName, borough: high.boroughName, priceGbp: high.pricePence / 100, observedAt: high.observedAt,
      url: londonPintPage.url + "#dearest",
    },
    highestBoroughAverage: { name: dearestBorough.name, averageGbp: dearestBorough.averageGbp, pubCount: dearestBorough.pubCount },
  };
}

export async function londonPintReport() {
  return publishedPints(await loadPublicPintIndexSnapshotOrThrow());
}

export async function pintIndex() {
  const [snapshot, zones] = await Promise.all([loadPublicPintIndexSnapshotOrThrow(), loadZonePintIndex()]);
  if (!zones) throw new Error("No zone data");
  const fares = { fareZones: zones.rows, zonesComputedAt: zones.computedAt };
  const published = publishedPints(snapshot);
  if (published) return { ...published, ...fares };
  const pubs = await london();
  const boroughs = LONDON_BOROUGHS.flatMap(name => {
    const prices = listedPriceCohortPrices(pubs.filter(p => canonicalBorough(p) === name));
    const averageGbp = averagePriceGbp(prices);
    return averageGbp === null ? [] : [{ name, averageGbp, pubCount: prices.length }];
  }).sort((a,b) => a.averageGbp - b.averageGbp);
  return {
    url: londonPintPage.url, basis: "Listed cheapest pints at public pubs. No published league yet.",
    averageGbp: averagePriceGbp(listedPriceCohortPrices(pubs)),
    observationWindow: snapshot.observationWindow, computedAt: new Date().toISOString(),
    boroughs, ...fares,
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

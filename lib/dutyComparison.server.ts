import "server-only";

import { cache } from "react";

import { canonicalBorough } from "@/lib/boroughs";
import { getCity } from "@/lib/cities";
import { matchDutyPrices, type DutyPricePair } from "@/lib/dutyComparison";
import { requireVenueAliasResolver } from "@/lib/venueAliases";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { DUTY_CENSUS_RISES_AT } from "@/lib/dutyCensus";
import { log } from "@/lib/log";
import { dutyCensusStore } from "@/lib/dutyCensusStore.server";

export type DutyPubPair = DutyPricePair & { pub: string };
export type DutyArea = {
  name: string;
  pairs: DutyPubPair[];
};

export const loadDutyAreas = cache(async function loadDutyAreas(): Promise<DutyArea[]> {
  const now = Date.now();
  if (now < Date.parse(DUTY_CENSUS_RISES_AT)) return [];
  try {
    const drops = await dutyCensusStore().observations(now);
    if (!drops.length) return [];
    const aliases = await requireVenueAliasResolver();
    const pairs = matchDutyPrices(drops.map((drop) => ({ ...drop, venueId: aliases.canonical(drop.venueId) })), now);
    if (!pairs.length) return [];
    const index = await readCityVenueIndex(getCity("london"));
    const areas = new Map<string, DutyArea>();
    for (const pair of pairs) {
      const venue = index?.get(pair.venueId)?.venue;
      if (!venue || !isPublicRankablePub(venue)) continue;
      const name = canonicalBorough({ primaryBorough: venue.borough }) ?? "Borough unrecorded";
      const area = areas.get(name) ?? { name, pairs: [] };
      area.pairs.push({ ...pair, pub: venue.name });
      areas.set(name, area);
    }
    return [...areas.values()].sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    log("warn", "duty_census.comparison_failed", { error: err instanceof Error ? err.message : String(err) });
    return [];
  }
});

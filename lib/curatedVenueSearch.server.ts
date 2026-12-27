import "server-only";

// Shared search over curated pub names and branch details.
//
// It was written inside `lib/wantedResolve.server.ts` and is now shared, because
// a second surface that wants "which pub did you mean" is a second matcher the
// moment it is copied: a Wanted paste and a pub shared into a message must land
// on the same pub for the same words, or the two surfaces are quietly disagreeing
// about what the index says.
// Branch terms must narrow namesakes before the result limit hides a branch.
//
// The index reads the slim pack with `fs`, so this is server-only. A browser
// gets these hits through an API response, never by importing this file.

import { normaliseUkPlaceQuery } from "@/lib/ukPlaceSearch";
import { getVenueIndex, type VenueRef } from "@/lib/venueIndex";
import { readVenueBranches } from "@/lib/venueBranches";
import { getPricedVenues, peekPricedVenues } from "@/lib/venuePriceIndex";
import { venueSearchNames } from "@/lib/venueSearchNames.mjs";
import { DEFAULT_CITY_ID, getCity, type CityId } from "@/lib/cities";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

/** The shortest query worth matching. One letter matches half of London. */
export const CURATED_VENUE_SEARCH_MIN_QUERY = 2;

export type CuratedVenueHit = {
  id: string;
  name: string;
  /** The pub's own borough. Empty when the index does not record one. */
  area: string;
};

async function getVenueBranches() {
  if (process.env.NODE_ENV !== "production") return getPricedVenues();
  return peekPricedVenues() ?? await readVenueBranches() ?? getPricedVenues();
}

type Scope = "all" | "pub-comparison";
type Branches = Awaited<ReturnType<typeof getVenueBranches>>;
type SearchText = { name: string; labels: string[]; branch: string; area: string };
type SearchRow = {
  id: string;
  venue: VenueRef;
  cityId: CityId | null;
  detail?: Branches[number];
  all?: SearchText;
  "pub-comparison"?: SearchText;
};

// Keep only the latest source pair. The branch reader filters closures into
// a new array on every call, but keeps the individual branch objects.
let prepared: { index: Map<string, VenueRef>; branches: Branches; rows: SearchRow[] } | undefined;

function searchRows(index: Map<string, VenueRef>, branches: Branches): SearchRow[] {
  const previous = prepared;
  if (previous?.index === index && previous.rows.length === index.size
    && previous.branches.length === branches.length
    && branches.every((branch, i) => branch === previous.branches[i])) return previous.rows;

  const details = new Map(branches.map((branch) => [branch.id, branch]));
  const rows: SearchRow[] = [];
  for (const [id, venue] of index) {
    rows.push({ id, venue, cityId: cityIdFromVenueId(id), detail: details.get(id) });
  }
  prepared = { index, branches: branches.slice(), rows };
  return rows;
}

function prepareText({ id, venue, cityId, detail }: SearchRow, scope: Scope): SearchText {
  const city = scope === "pub-comparison" && cityId ? getCity(cityId).displayName : "";
  const area = city && (!venue.borough || venue.borough === "London") ? city : venue.borough;
  const name = typeof venue.name === "string" ? venue.name : "";
  const names = venueSearchNames({ id, name, sourceName: venue.sourceName });
  const branch = normaliseUkPlaceQuery([
    ...names, area, city, detail?.locality, detail?.address,
  ].filter(Boolean).join(" "));
  return { name, labels: names.map(normaliseUkPlaceQuery), branch, area: area || "" };
}

/**
 * Three tiers, best first: an exact name, a name (or one of its words) that
 * starts with the query, then a name that merely contains it. Ties break on the
 * name so two runs of the same query cannot order two pubs differently.
 */
function matchTier(hay: string, query: string): number | null {
  if (!hay.includes(query)) return null;
  if (hay === query) return 0;
  if (hay.startsWith(query) || hay.split(" ").some((word) => word.startsWith(query))) {
    return 1;
  }
  return 2;
}

function bestTier({ labels, branch }: SearchText, query: string, words: string[]): number | null {
  let best: number | null = null;
  for (const label of labels) {
    const tier = matchTier(label, query);
    if (tier !== null && (best === null || tier < best)) best = tier;
  }
  if (best !== null) return best;
  for (const word of words) {
    if (!branch.includes(word)) return null;
  }
  return 3;
}

export async function searchCuratedVenues(
  rawQuery: string,
  limit: number,
  scope: Scope = "all",
  inCity: CityId | null = null,
): Promise<CuratedVenueHit[]> {
  const query = normaliseUkPlaceQuery(rawQuery);
  if (query.length < CURATED_VENUE_SEARCH_MIN_QUERY || limit <= 0) return [];
  const [index, venues] = await Promise.all([getVenueIndex(), getVenueBranches().catch(() => [])]);
  if (!venues.length && scope !== "pub-comparison") throw new Error("Curated venue details are unavailable");
  const words = query.split(" ").filter(Boolean);
  const scored: { tier: number; hit: CuratedVenueHit }[] = [];
  for (const row of searchRows(index, venues)) {
    if (inCity && (row.cityId ?? DEFAULT_CITY_ID) !== inCity) continue;
    const textScope = row.cityId ? scope : "all";
    const text = row[textScope] ??= prepareText(row, textScope);
    const tier = bestTier(text, query, words);
    if (tier === null) continue;
    const { id, venue } = row;
    if (isVerifiedClosedVenue(id)) continue;
    if (scope === "pub-comparison" && (venue.retired || !isPublicRankablePub(venue)
      || isNationalBaseVenueId(id))) continue;
    scored.push({ tier, hit: { id, name: text.name, area: text.area } });
  }
  scored.sort((left, right) => {
    if (left.tier !== right.tier) return left.tier - right.tier;
    return left.hit.name.localeCompare(right.hit.name, "en-GB");
  });
  return scored.slice(0, limit).map((row) => row.hit);
}

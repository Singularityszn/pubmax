import "server-only";

// Server-side UK and Irish pub name search over the generated compact index.
// Phones never download the country-wide pack; this module opens the file once
// per instance and answers GET /api/map-search.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { haversineKm } from "@/lib/haversine";

import { UK_PUB_SEARCH_INDEX_FILE } from "@/lib/ukPubSearchIndexFile.mjs";
import { currentUkPubAddress } from "@/lib/ukPubAddress";
import { reviewedClubs } from "@/lib/ukBaseClubs";
import { currentUkPubName, ukBaseIdFor } from "@/lib/ukBasePubs";
import { displayVenueName } from "@/lib/venueDisplay";
import { normaliseMapSearchText } from "@/lib/mapSearchNameMatch";
import { pubPostalCode } from "@/lib/pubPostalCode.mjs";
import { normaliseUkPlaceQuery } from "@/lib/ukPlaceSearch";
import { verifiedClosedOsmRefs } from "@/lib/verifiedClosedPubs";

const INDEX_FILE = join(
  /* turbopackIgnore: true */ process.cwd(),
  UK_PUB_SEARCH_INDEX_FILE,
);

export type UkNationalPubHit = {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
};

export type NationalPubRow = Readonly<UkNationalPubHit & { osmRef: string }>;

type IndexRow = NationalPubRow & {
  search: string;
  formerSearch?: string;
};

let rows: IndexRow[] | null = null;
let reported = false;

type BranchQuery = { firstWord: string; splits: { name: string; place: string }[] };

function branchQuery(query: string): BranchQuery | null {
  const words = normaliseMapSearchText(query).split(" ");
  const firstWord = words[0];
  if (!firstWord || words.length < 2) return null;
  const splits: BranchQuery["splits"] = [];
  for (let i = 1; i < words.length; i++) {
    const name = words.slice(0, i).join(" ");
    if (name !== "the") splits.push({ name, place: words.slice(i).join(" ") });
  }
  return splits.length ? { firstWord, splits } : null;
}

function matchTier(
  hay: string, query: string, wordPrefix: string | null, branch: BranchQuery | null, address: string,
): number | null {
  if (!hay) return null;
  if (hay === query) return 0;
  if (hay.startsWith(query) || (wordPrefix !== null && hay.includes(wordPrefix))) {
    return 1;
  }
  if (query.length >= 2 && hay.includes(query)) return 2;
  // Match the pub first, then a whole place or street. A search for
  // "New Inn Hull" must not match Terrace Inn on Penkhull New Road.
  if (address && branch && hay.includes(branch.firstWord)) {
    const label = ` ${normaliseMapSearchText(hay)} `;
    for (const { name, place } of branch.splits) {
      if (!label.includes(` ${name} `)) continue;
      if (` ${normaliseMapSearchText(address)} `.includes(` ${place} `)) return 3;
    }
  }
  return null;
}

function parseCountryPubs(pubs: unknown[], country: "uk" | "ie"): IndexRow[] {
  const parsed: IndexRow[] = [];
  for (const value of pubs) {
    if (!Array.isArray(value) || value.length !== 5) continue;
    const [osmRef, name, address, lat, lng] = value;
    if (typeof osmRef !== "string" || !osmRef) continue;
    if (typeof name !== "string" || !name.trim()) continue;
    if (typeof lat !== "number" || !Number.isFinite(lat)) continue;
    if (typeof lng !== "number" || !Number.isFinite(lng)) continue;
    const mappedName = name.trim();
    const currentName = currentUkPubName(osmRef, mappedName);
    parsed.push({
      osmRef,
      id: ukBaseIdFor(osmRef, country),
      name: currentName,
      search: normaliseUkPlaceQuery(currentName),
      ...(currentName !== mappedName ? { formerSearch: normaliseUkPlaceQuery(mappedName) } : {}),
      address: currentUkPubAddress(osmRef, typeof address === "string" ? address : "", mappedName),
      lat,
      lng,
    });
  }
  if (parsed.length === 0) throw new Error("index has no usable rows");
  return parsed;
}

function parseIndex(raw: unknown): IndexRow[] {
  if (!raw || typeof raw !== "object") throw new Error("index root missing");
  const { pubs, irelandPubs } = raw as { pubs?: unknown; irelandPubs?: unknown };
  if (!Array.isArray(pubs)) throw new Error("index pubs missing");
  const uk = parseCountryPubs(pubs, "uk");
  if (irelandPubs === undefined) return uk;
  if (!Array.isArray(irelandPubs)) throw new Error("invalid Irish pub index");
  return uk.concat(parseCountryPubs(irelandPubs, "ie"));
}

function getRows(): IndexRow[] | null {
  if (rows) return rows;
  try {
    const raw = JSON.parse(
      readFileSync(/* turbopackIgnore: true */ INDEX_FILE, "utf8"),
    ) as unknown;
    rows = parseIndex(raw);
    reported = false;
    return rows;
  } catch (error) {
    if (!reported) {
      reported = true;
      console.error(
        `[uk-pub-search] ${UK_PUB_SEARCH_INDEX_FILE} is unreadable; national pub search is degraded`,
        error,
      );
    }
    return null;
  }
}

/** Shared source rows. Importers apply display names and current closures when selecting candidates. */
export function getUkNationalPubRows(): readonly NationalPubRow[] | null {
  return getRows();
}

export function getUkNationalPubCatalog(): {
  status: "ready" | "degraded";
  pubs: (UkNationalPubHit & { closed: boolean })[];
} {
  const index = getRows();
  if (!index) return { status: "degraded", pubs: [] };
  const closedRefs = verifiedClosedOsmRefs();
  return {
    status: "ready",
    pubs: index.map((row) => ({
      id: row.id,
      name: displayVenueName(row.name),
      address: row.address,
      lat: row.lat,
      lng: row.lng,
      closed: closedRefs.has(row.osmRef),
    })),
  };
}

/** Test-only: inject a parsed index (or clear with null). */
export function __setUkNationalPubSearchIndexForTests(
  raw: unknown | null,
): void {
  rows = raw === null ? null : parseIndex(raw);
  reported = false;
}

/** Check the compact points first. Only the local base shards need to be opened. */
export function ukNationalPubsNear(origin: [number, number], radiusKm: number): string[] | null {
  const index = getRows();
  if (!index) return null;
  const closed = verifiedClosedOsmRefs();
  return index.flatMap((row) => {
    if (Math.abs(row.lat - origin[1]) * 110 > radiusKm || closed.has(row.osmRef)) return [];
    return haversineKm(origin, [row.lng, row.lat]) <= radiusKm ? [row.id] : [];
  });
}

// The map can find a club outside the current viewport. The pub catalogue,
// price comparisons and nearby pub lookups keep the original index.
const mapClubs: IndexRow[] = reviewedClubs.map((club) => ({
  id: club.id, name: club.name, address: club.address, lat: club.lat, lng: club.lng,
  osmRef: club.id.slice("venue-uk-".length), search: normaliseUkPlaceQuery(club.name),
  formerSearch: "sourceName" in club ? normaliseUkPlaceQuery(club.sourceName) : undefined,
}));

type ScoredPub = { tier: number; row: IndexRow };

function comparePubs(left: ScoredPub, right: ScoredPub): number {
  return left.tier - right.tier || left.row.name.localeCompare(right.row.name, "en-GB");
}

export function searchUkNationalPubs(
  rawQuery: string,
  limit = 8,
  closedOsmRefs: ReadonlySet<string> = verifiedClosedOsmRefs(),
  includeAddress = false,
  scope: "pubs" | "map" = "pubs",
): { status: "ready" | "degraded"; hits: UkNationalPubHit[] } {
  const query = normaliseUkPlaceQuery(rawQuery);
  const maxHits = Math.trunc(limit) || 0;
  if (query.length < 2 || maxHits <= 0) {
    return { status: getRows() ? "ready" : "degraded", hits: [] };
  }
  const index = getRows();
  if (!index) return { status: "degraded", hits: [] };

  const wordPrefix = query.includes(" ") ? null : ` ${query}`;
  const postal = includeAddress ? pubPostalCode(query) : null;
  const addressCode = postal && new RegExp("\\b" + postal.code.replace(" ", "\\s*") + "\\b", "i");
  const branch = includeAddress && !postal ? branchQuery(query) : null;
  // Leave room for a batch of better matches even when the caller wants very few.
  const batchSize = Math.max(128, 2 * maxHits);
  const scored: ScoredPub[] = [];
  let cutoff: ScoredPub | undefined;
  function consider(candidate: ScoredPub) {
    // A later tie cannot displace an earlier match in the stable sort.
    if (cutoff && comparePubs(candidate, cutoff) >= 0) return;
    scored.push(candidate);
    if (scored.length === batchSize) {
      scored.sort(comparePubs);
      scored.length = maxHits;
      cutoff = scored[maxHits - 1];
    }
  }

  for (const group of scope === "map" ? [index, mapClubs] : [index]) {
    for (const row of group) {
      if (closedOsmRefs.has(row.osmRef)) continue;
      if (postal && addressCode) {
        if (row.id.startsWith("venue-" + postal.country + "-") && addressCode.test(row.address)) {
          consider({ tier: 0, row });
        }
        continue;
      }
      let tier = matchTier(row.search, query, wordPrefix, branch, row.address);
      if (tier === null && row.formerSearch) {
        tier = matchTier(row.formerSearch, query, wordPrefix, branch, row.address);
      }
      if (tier === null) continue;
      consider({ tier, row });
    }
  }

  const hits = scored.sort(comparePubs).slice(0, maxHits).map(({ row }) => ({
    id: row.id,
    name: displayVenueName(row.name),
    address: row.address,
    lat: row.lat,
    lng: row.lng,
  }));

  return { status: "ready", hits };
}

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expandUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { boroughNameForPoint } from "@/lib/londonBoroughPoint.mjs";
import { hostOfUrl, NOT_A_PUBS_OWN_SITE } from "./exaSites.mjs";

type SnapshotVenue = {
  osmId: string;
  name: string;
  amenity: string;
  lat: number;
  lng: number;
  address?: string;
  postcode?: string;
  website?: string;
  operator?: string;
};

export type Target = {
  venueId: string;
  name: string;
  kind: string;
  address: string;
  postcode: string | null;
  borough: string;
  url: string;
  host: string;
  chain: boolean;
};

type KnownRow = {
  venueId: string;
  standing: string;
  category: string;
  drinkLabel?: string;
  priceGbp: number;
  servingSize?: string;
};

function json<T>(path: string): T {
  return JSON.parse(readFileSync(resolve(path), "utf8")) as T;
}

function normalisedUrl(value: string): string | null {
  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function readCoverageInputs(excludedHosts: ReadonlySet<string>) {
  const snapshots = json<{ pubs: SnapshotVenue[] }>("data/osm/uk/uk_osm_pubs.json");
  const boundaries = json<Parameters<typeof boroughNameForPoint>[2]>("data/london_boroughs_simplified.json");
  const prices = expandUkPriceBundleRows(json<unknown>("public/data/uk_prices/rows.json")) as KnownRow[];
  const known = prices.filter((row) => row.standing !== "estimate");
  const base = json<{ urlPrefix: string; shards: { id: string }[] }>("public/data/uk_base/manifest.json");
  type Shard = { pubs: Array<[ref: string, name: string, type: string, lat: number, lng: number, owner?: string]> };
  const identity = new Map<string, string>();
  for (const { id } of base.shards) {
    for (const [ref, name, , , , owner] of json<Shard>(`public${base.urlPrefix}/${id}.json`).pubs) {
      if (name) identity.set(ref, owner || `venue-uk-${ref}`);
    }
  }
  const knownBeer = new Set(known.filter((row) => row.category === "beer").map((row) => row.venueId));
  const byBorough = new Map<string, { total: number; priced: number; targets: Target[] }>();
  const added = new Set<string>();
  const websiteCounts = new Map<string, number>();
  for (const pub of snapshots.pubs) {
    const website = pub.website && normalisedUrl(pub.website);
    const host = website && hostOfUrl(website);
    if (host) websiteCounts.set(host, (websiteCounts.get(host) ?? 0) + 1);
  }
  for (const pub of snapshots.pubs) {
    const ref = /^(node|way|relation)\/(\d+)$/.exec(pub.osmId);
    const venueId = ref?.[1] && ref[2] ? identity.get(ref[1].charAt(0) + ref[2]) : null;
    if (!venueId || added.has(venueId)) continue;
    const borough = boroughNameForPoint(pub.lat, pub.lng, boundaries);
    if (!borough) continue;
    added.add(venueId);
    const entry = byBorough.get(borough) ?? { total: 0, priced: 0, targets: [] };
    byBorough.set(borough, entry);
    entry.total += 1;
    if (knownBeer.has(venueId)) entry.priced += 1;
    const url = pub.website && normalisedUrl(pub.website);
    const host = url && hostOfUrl(url);
    if (!url || !host || !pub.address || NOT_A_PUBS_OWN_SITE.test(host) || excludedHosts.has(host)) continue;
    entry.targets.push({
      venueId, name: pub.name, kind: pub.amenity, address: pub.address, postcode: pub.postcode ?? null,
      borough, url, host, chain: (websiteCounts.get(host) ?? 0) > 1,
    });
  }

  const boroughs = [...byBorough.values()].sort((a, b) => a.priced / a.total - b.priced / b.total);
  const targets: Target[] = [];
  const usedHosts = new Map<string, number>();
  // Give each borough one place per round, with the least covered boroughs first.
  for (let round = 0; targets.length < 100; round += 1) {
    const before = targets.length;
    for (const borough of boroughs) {
      const target = borough.targets.find((candidate) =>
        candidate.chain === (round === 1) && (usedHosts.get(candidate.host) ?? 0) < 4 && !targets.includes(candidate),
      ) ?? borough.targets.find((candidate) =>
        (usedHosts.get(candidate.host) ?? 0) < 4 && !targets.includes(candidate),
      );
      if (!target) continue;
      targets.push(target);
      usedHosts.set(target.host, (usedHosts.get(target.host) ?? 0) + 1);
      if (targets.length === 100) break;
    }
    if (targets.length === before) throw new Error("The eligible roster contains fewer than 100 venues.");
  }
  return {
    targets,
    known,
    boroughBaseline: Object.fromEntries([...byBorough].map(([borough, { total, priced }]) => [borough, { total, priced }])),
  };
}

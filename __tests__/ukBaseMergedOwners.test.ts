import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { londonOsmCandidates, londonOsmOwner, outerLondonOwnerForPub, outerLondonOwnerIndex } from "@/lib/outerLondonOwnership.mjs";
import { stableVenueIdFromKey, venueGroupingKey } from "@/scripts/lib/venueCanonicalization.mjs";

const ROOT = process.cwd();
const readJson = (relative: string) => JSON.parse(readFileSync(path.join(ROOT, relative), "utf8"));

describe("a base pub whose curated record was merged away", () => {
  it("is owned by the venue that kept it", () => {
    const pub = { name: "Mc Glynn's Bar", address: "70, Willesden Lane, London, NW6 7SX", lat: 51.5434, lng: -0.1948 };
    const ownId = stableVenueIdFromKey(
      venueGroupingKey({ pub_name: pub.name, address: pub.address, latitude: pub.lat, longitude: pub.lng }),
    );
    const kept = { id: "venue-kept", name: "McGlynn’s Bar", lat: 51.5434, lng: -0.1948 };
    expect(outerLondonOwnerForPub(pub, [kept])).toBeNull();
    expect(outerLondonOwnerForPub(pub, [kept], { [ownId]: "venue-kept" })).toBe("venue-kept");

    const namesake = { ...kept, id: "venue-nearby", name: pub.name };
    const venues = [kept, namesake];
    const indexed = outerLondonOwnerIndex([namesake, { ...kept, lat: 51 }], { [ownId]: kept.id });
    expect(indexed(pub)).toBe(kept.id);
    const [candidate] = londonOsmCandidates(venues, [
      { ...pub, osmId: "node/1", curatedRef: { source: "outer-london-osm-seed" } },
    ]);
    if (!candidate) throw new Error("missing outer London pub");
    const hasVenue = (id: string) => venues.some((venue) => venue.id === id);
    expect(londonOsmOwner(candidate, {}, hasVenue)).toBe(namesake.id);
    expect(londonOsmOwner(candidate, { [ownId]: kept.id }, hasVenue)).toBe(kept.id);
  });

  it("keeps the first curated venue when two namesakes are equally far north and south", () => {
    const pub = { name: "The Anchor", lat: 51.5, lng: -0.1 };
    const north = { ...pub, id: "north", lat: 51.501 };
    const south = { ...pub, id: "south", lat: 51.499 };
    expect(outerLondonOwnerIndex([north, south])(pub)).toBe(north.id);
    expect(outerLondonOwnerIndex([south, north])(pub)).toBe(south.id);
  });

  it("is never left on a merged-away id in the committed packs", () => {
    const aliases = readJson("public/data/venue_id_aliases.json").aliases as Record<string, string>;
    const manifest = readJson("public/data/uk_base/manifest.json") as {
      urlPrefix?: string;
      shards: { id: string }[];
    };
    const stale: string[] = [];
    for (const shard of manifest.shards) {
      const pack = readJson(path.join("public", manifest.urlPrefix ?? "data/uk_base", `${shard.id}.json`)) as {
        pubs?: unknown[][];
      };
      for (const row of pack.pubs ?? []) {
        const owner = row[5];
        if (typeof owner === "string" && owner in aliases) stale.push(`${String(row[0])}:${owner}`);
      }
    }
    expect(stale).toEqual([]);
  });
});

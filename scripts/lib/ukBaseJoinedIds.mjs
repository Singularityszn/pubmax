// The `venue-uk-*` ids whose pub is a curated venue, for lib/venueAliases.ts.
//
// The shard builder gives a base row its curated owner on location evidence,
// and the map then draws the curated pin alone. What people logged, saved or
// rated under the base id belongs to that venue, so the server reads it there.
// This file holds only those owners. It never matches a pub by itself.

import {
  UK_BASE_JOINED_IDS_FILE,
  flattenVenueAliasChains,
} from "../../lib/venueAliasesFile.mjs";
import { haversineMeters } from "../../lib/greatCircle.mjs";
import { NEAR_NAME_OWNER_RADIUS_M } from "../../lib/outerLondonOwnership.mjs";

export { UK_BASE_JOINED_IDS_FILE };

/**
 * The document the next rows publish. When several rows name one owner, only
 * those this close to it count, because "The Coach & Horses" on the next
 * street can share an owner by name. Throws when an id has two owners, when an
 * owner is not a live curated venue, or when the ids form a chain or a circle.
 *
 * @param {ReadonlyArray<ReadonlyArray<unknown>>} rows shard rows `[osmRef, name, address, lat, lng, curatedVenueId, ...]`
 * @param {ReadonlyMap<string, { lat: number, lng: number }>} curatedById
 * @param {Iterable<readonly [string, string]>} aliasPairs every `oldId -> currentId` pair the alias files hold
 * @returns {{ doc: { joined: Record<string, string> }, leftOut: string[] }}
 */
export function planUkBaseJoinedIds(rows, curatedById, aliasPairs) {
  const aliases = new Map(aliasPairs);
  const ownerByRef = new Map();
  const rowsByOwner = new Map();
  for (const row of rows) {
    const [ref, , , , , owner] = row;
    if (!owner) continue;
    const held = ownerByRef.get(ref);
    if (held && held !== owner) throw new Error(`venue-uk-${ref} is joined to two pubs: ${held} and ${owner}`);
    if (!curatedById.has(owner)) throw new Error(`venue-uk-${ref} is joined to ${owner}, which is not a listed pub`);
    if (aliases.has(owner) || aliases.has(`venue-uk-${ref}`)) {
      throw new Error(`venue-uk-${ref} -> ${owner} forms a chain with the venue id aliases`);
    }
    ownerByRef.set(ref, owner);
    rowsByOwner.set(owner, [...(rowsByOwner.get(owner) ?? []), row]);
  }
  for (const [ref, owner] of ownerByRef) {
    if (ownerByRef.has(owner.replace(/^venue-uk-/, ""))) {
      throw new Error(`venue-uk-${ref} -> ${owner} forms a chain, because ${owner} is joined too`);
    }
  }
  const leftOut = [];
  for (const [owner, claims] of rowsByOwner) {
    if (claims.length === 1) continue;
    const { lat, lng } = curatedById.get(owner);
    for (const [ref, , , rowLat, rowLng] of claims) {
      if (haversineMeters(lat, lng, rowLat, rowLng) <= NEAR_NAME_OWNER_RADIUS_M) continue;
      ownerByRef.delete(ref);
      leftOut.push(ref);
    }
  }
  flattenVenueAliasChains([...aliases, ...[...ownerByRef].map(([ref, owner]) => [`venue-uk-${ref}`, owner])]);
  return {
    doc: { joined: Object.fromEntries([...ownerByRef].sort(([a], [b]) => (a < b ? -1 : 1))) },
    leftOut: leftOut.sort(),
  };
}

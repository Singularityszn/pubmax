import { isUkBaseListedPint } from "@/lib/ukBaseListedPrice.mjs";
import { isUkBaseId, ukBaseIdFor } from "@/lib/ukBasePubs";
import type { VenueAliasMaps } from "@/lib/venueAliasMap";
import type { Venue } from "@/lib/venues";
import reviewedLondonLinks from "./reviewedLondonLinks.json";

export type UkBaseSelectionSuccessor =
  | { kind: "curated"; venueId: string }
  | { kind: "retired"; name: string };

/**
 * What a dropped UK base id opens instead of a base pin, or null when the base
 * layer answers it (a live id, or one re-mapped to another base id). A row a
 * still-listed curated venue owned opens that venue; a pub that left the map
 * opens the notice that it may have closed.
 */
export function ukBaseSelectionSuccessor(
  maps: VenueAliasMaps,
  id: string,
  reviewedOwnerId = "",
): UkBaseSelectionSuccessor | null {
  if (!isUkBaseId(id)) return null;
  const current = maps.aliases.get(id) ?? id;
  if (!isUkBaseId(current)) return { kind: "curated", venueId: current };
  const name = maps.retiredNames.get(current);
  if (name) return { kind: "retired", name };
  if (!reviewedOwnerId || !maps.read || maps.aliases.has(id)) return null;
  return REVIEWED_LONDON_OWNERS.get(id) === reviewedOwnerId
    ? { kind: "curated", venueId: reviewedOwnerId }
    : null;
}

const REVIEWED_LONDON_OWNERS: ReadonlyMap<string, string> = new Map(
  reviewedLondonLinks.flatMap(({ osmId, id }): [string, string][] =>
    osmId ? [[ukBaseIdFor(osmId.replace(/^([nwr])[a-z]*\//, "$1")), id]] : []),
);

export function reviewedLondonOwnerFor(
  selectedVenueId: string,
  basePub: { id: string; curatedVenueId: string; listedPint?: unknown } | null,
  loadedVenues: ReadonlyMap<string, Pick<Venue, "bundlePint" | "fairPint" | "priceObservedAt">>,
): string {
  const owner = REVIEWED_LONDON_OWNERS.get(selectedVenueId);
  if (!owner || basePub?.id !== selectedVenueId || basePub.curatedVenueId !== owner) return "";
  const venue = loadedVenues.get(owner);
  if (!venue) return "";
  const pint = basePub.listedPint;
  if (pint === undefined) return owner;
  // A joined pin can repeat the owner's pint or carry a different listing of its own.
  if (!isUkBaseListedPint(pint) || !pint[1] || !venue.bundlePint) return "";
  return venue.fairPint?.[0] === pint[0] && venue.priceObservedAt === pint[1] ? owner : "";
}

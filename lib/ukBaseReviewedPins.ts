import { haversineMeters } from "@/lib/greatCircle.mjs";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { isVerifiedClosedPub } from "@/lib/verifiedClosedPubs";

// One reviewed duplicate. OSM way/68665631 is an unnamed building outline
// 2.89m from node/13069601460, The Black Lion, The Street, Lynsted, ME9 0RJ
// (FSA 1895183, no other pub within 100m). The map draws only the named pub
// and the building id resolves to it. Any drift in either record, or an absent
// owner, keeps the raw behaviour. Source shards and counts are never changed.
const DUPLICATE_ID = "venue-uk-w68665631";
const OWNER_ID = "venue-uk-n13069601460";
const OWNER_NAME = "The Black Lion";
const ADDRESS = "The Street, Lynsted, ME9 0RJ";
const VERIFIED_LAT = 51.3145531;
const VERIFIED_LNG = 0.7863808;
const PAIR_MAX_METERS = 5;
const VERIFIED_MAX_METERS = 10;

function nearVerified(pub: UkBasePub): boolean {
  return haversineMeters(pub.lat, pub.lng, VERIFIED_LAT, VERIFIED_LNG) <= VERIFIED_MAX_METERS;
}

/** The named owner of `building` in `pubs`, only when both records match the review exactly. */
function confirmedOwner(building: UkBasePub, pubs: readonly UkBasePub[]): UkBasePub | null {
  if (!(building.id === DUPLICATE_ID && building.unnamed === true && !building.listedPint &&
    building.kind === "pub" && building.address === ADDRESS && building.curatedVenueId === "" &&
    nearVerified(building))) return null;
  const owner = pubs.find((pub) => pub.id === OWNER_ID);
  return owner && owner.unnamed === undefined && owner.name === OWNER_NAME && owner.kind === "pub" &&
    owner.address === ADDRESS && owner.curatedVenueId === "" && nearVerified(owner) &&
    haversineMeters(building.lat, building.lng, owner.lat, owner.lng) <= PAIR_MAX_METERS
    ? owner
    : null;
}

/** Raw pins without the reviewed duplicate, when its pair is confirmed. Apply before closure filtering. */
export function withoutReviewedDuplicates(pubs: UkBasePub[]): UkBasePub[] {
  const building = pubs.find((pub) => pub.id === DUPLICATE_ID);
  return building && confirmedOwner(building, pubs) ? pubs.filter((pub) => pub !== building) : pubs;
}

/**
 * The pub an already closure-checked id read from `pubs` opens. For the confirmed
 * duplicate this is its named owner, or null when that owner is closed.
 */
export function resolveReviewedPin(
  hit: UkBasePub,
  pubs: readonly UkBasePub[],
  closedOsmRefs?: ReadonlySet<string>,
): UkBasePub | null {
  if (hit.id !== DUPLICATE_ID) return hit;
  const owner = confirmedOwner(hit, pubs);
  if (!owner) return hit;
  return isVerifiedClosedPub(owner.id, closedOsmRefs) ? null : owner;
}

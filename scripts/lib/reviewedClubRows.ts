import { nearNameOwnerIndex, outerLondonOwnerForPub, type OuterLondonCuratedVenue } from "@/lib/outerLondonOwnership.mjs";
import { reviewedClubs } from "@/lib/ukBaseClubs";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

type Snapshot = Record<string, unknown>;

// An OSM ref can survive a change of business. Check the complete location
// before a previous menu or offer can follow that ref to its new occupant.
export function sameClubSource(row: Snapshot, club: (typeof reviewedClubs)[number]) {
  return row.osmId === club.osmId && row.kind === "club" && row.amenity === "nightclub" &&
    row.taxonomyKey === "nightclub" && row.operator === null && row.name === club.name &&
    row.website === club.website && row.address === club.address && row.postcode === club.postcode &&
    row.lat === club.lat && row.lng === club.lng;
}

export function reviewedClubRows(
  venues: Snapshot[], existing: OuterLondonCuratedVenue[], reserved: ReadonlySet<string>,
) {
  const nearby = nearNameOwnerIndex(existing);
  return reviewedClubs.map((club) => {
    const matches = venues.filter((row) => row.osmId === club.osmId);
    const source = matches[0];
    if (matches.length !== 1 || !source || !sameClubSource(source, club) ||
        reserved.has(club.osmId) || reserved.has(club.id) || isVerifiedClosedVenue(club.id) ||
        outerLondonOwnerForPub(club, existing) || nearby(club)) {
      throw new Error(`Review the club and its menu before publishing ${club.name}`);
    }
    return source;
  });
}

import { nearNameOwnerIndex, outerLondonOwnerForPub, type OuterLondonCuratedVenue } from "@/lib/outerLondonOwnership.mjs";
import { isClubMenuSource, reviewedBaseClub, reviewedClubs } from "@/lib/ukBaseClubs";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

type Snapshot = Record<string, unknown>;

// An OSM ref can survive a change of business. Check the complete location
// before a previous menu or offer can follow that ref to its new occupant.
export function sameClubSource(row: Snapshot, club: (typeof reviewedClubs)[number]) {
  const operator = "operator" in club ? club.operator : null;
  const name = "sourceName" in club ? club.sourceName : club.name;
  const address = "sourceAddress" in club ? club.sourceAddress : club.address;
  const postcode = "sourcePostcode" in club ? club.sourcePostcode : club.postcode;
  const website = "sourceWebsite" in club ? club.sourceWebsite : club.website;
  return row.osmId === club.osmId && row.kind === "club" && row.amenity === "nightclub" &&
    row.taxonomyKey === "nightclub" && row.operator === operator && row.name === name &&
    row.website === website && row.address === address && row.postcode === postcode &&
    row.lat === club.lat && row.lng === club.lng;
}

// Null means the row has no club identity. The normal pub or bar rules follow.
const clubRefs = new Set<unknown>(reviewedClubs.map((club) => club.osmId));

export function clubMenuMatch(row: Snapshot, snapshot: Snapshot): boolean | null {
  const club = reviewedBaseClub(row.venueId);
  if (!club) return isClubMenuSource(row.sourceUrl) || clubRefs.has(row.osmId) ? false : null;
  return "menu" in club && row.osmId === club.osmId && sameClubSource(snapshot, club) &&
    row.name === club.name && row.sourceUrl === club.menu && row.postcode === club.postcode && row.menuOnly === true &&
    row.lat === Number(club.lat.toFixed(5)) && row.lng === Number(club.lng.toFixed(5));
}

export function reviewedClubRows(
  venues: Snapshot[], existing: OuterLondonCuratedVenue[], reserved: ReadonlySet<string>,
): Snapshot[] {
  const nearby = nearNameOwnerIndex(existing);
  return reviewedClubs.map((club) => {
    const matches = venues.filter((row) => row.osmId === club.osmId);
    const source = matches[0];
    if (matches.length !== 1 || !source || !sameClubSource(source, club) ||
        reserved.has(club.osmId) || reserved.has(club.id) || isVerifiedClosedVenue(club.id) ||
        outerLondonOwnerForPub(club, existing) || nearby(club) ||
        ("sourceName" in club && nearby({ ...club, name: club.sourceName }))) {
      throw new Error(`Review the club and its menu before publishing ${club.name}`);
    }
    return { ...source, name: club.name, address: club.address };
  });
}

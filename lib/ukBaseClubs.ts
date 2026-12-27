import type { UkBasePub } from "@/lib/ukBasePubs";

// Only these reviewed nightclub objects have a public venue page. The wider
// OSM "club" group also contains members' clubs and music venues.
export const musicHall = {
  id: "venue-uk-n6979189202", osmId: "node/6979189202",
  name: "Brighton Music Hall", address: "127-131, King's Road Arches, Brighton, BN1 2FN",
  shortAddress: "127-131 King’s Road Arches, BN1\u00a02FN",
  postcode: "BN1 2FN", website: "https://www.brightonmusichall.co.uk/",
  lat: 50.8207325, lng: -0.1466374,
  checkedAt: "2026-12-27T03:36:42.245Z",
  menu: "https://www.brightonmusichall.co.uk/_files/ugd/79d6b2_d94f2f1a8beb496faef62ed3ad4049da.pdf",
} as const;

export const oculist = {
  id: "venue-uk-n1528989426", osmId: "node/1528989426",
  name: "Oculist", address: "2, Boyces Street, Brighton, BN1 1AN",
  shortAddress: "2 Boyce’s Street, BN1\u00a01AN",
  postcode: "BN1 1AN", website: "https://www.oculist.pub/",
  lat: 50.8222527, lng: -0.1439719,
  weekly: "https://www.oculist.pub/drinks-deals-brighton",
  students: "https://www.oculist.pub/student-drinks-deals-brighton",
} as const;

export const reviewedClubs = [musicHall, oculist] as const;

export function reviewedBaseClub(id: unknown) {
  if (id === musicHall.id) return musicHall;
  if (id === oculist.id) return oculist;
  return undefined;
}

/** A cold visit and a rendered pin must agree on the venue. Never inherit
 * price fields from a cached response or a feature for a different kind. */
export function restoreClub(row: Record<string, unknown>): UkBasePub | null {
  const club = reviewedBaseClub(row.id);
  if (!club || row.kind !== "club" || row.name !== club.name || row.address !== club.address ||
      row.unnamed || row.curatedVenueId || row.currency) return null;
  return {
    id: club.id, kind: "club", name: club.name, address: club.address, curatedVenueId: "",
    lat: Number(club.lat.toFixed(5)), lng: Number(club.lng.toFixed(5)),
  };
}

// The operator page is specific to this branch. A forwarded id, a different
// serving or a price with no restriction must not supply a pub comparison.
export function isClubMenuPrice(row: Record<string, unknown>): boolean {
  if (row.venueId !== musicHall.id || row.name !== musicHall.name || row.sourceUrl !== musicHall.menu ||
      row.publisher !== "brightonmusichall.co.uk" || row.lane !== "site-harvest" ||
      row.menuOnly !== true || row.priceColumn !== undefined) return false;
  const size = row.servingSize;
  switch (row.category) {
    case "beer":
    case "other":
      return size === "Half pint" || size === "Pint" || size === "4 pint pitcher" || size === "Bottle";
    case "cocktail":
      return size === "Glass" || size === "Jug" || size === "Not stated";
    case "shot":
      return size === "Shooter";
    case "coffee":
      return size === "Not stated";
    case "soft-drink":
      return size === "Can" || size === "Not stated";
    case "alcohol-free":
      return size === "Not stated";
    default:
      return false;
  }
}

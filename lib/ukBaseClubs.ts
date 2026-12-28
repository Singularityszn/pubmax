import { akademia, akademiaServing } from "@/lib/akademiaClubMenu";
import { holborn, holbornServing } from "@/lib/holbornClubMenu";
import { independentClubMenus, independentClubServing } from "@/lib/independentClubMenus";
import { regionalClubMenus, regionalClubServing } from "@/lib/regionalClubMenus";
import type { UkBasePub } from "@/lib/ukBasePubs";

// Only these reviewed nightclub objects have a public venue page. The wider
// OSM "club" group also contains members' clubs and music venues.
export const musicHall = {
  id: "venue-uk-n6979189202", osmId: "node/6979189202",
  name: "Brighton Music Hall", address: "127-131, King's Road Arches, Brighton, BN1 2FN",
  shortAddress: "127-131 King’s Road Arches, BN1\u00a02FN",
  city: "Brighton", publisher: "brightonmusichall.co.uk",
  postcode: "BN1 2FN", website: "https://www.brightonmusichall.co.uk/",
  lat: 50.8207325, lng: -0.1466374,
  checkedAt: "2026-12-27T03:36:42.245Z",
  menu: "https://www.brightonmusichall.co.uk/_files/ugd/79d6b2_d94f2f1a8beb496faef62ed3ad4049da.pdf",
} as const;

export const oculist = {
  id: "venue-uk-n1528989426", osmId: "node/1528989426",
  name: "Oculist", address: "2, Boyces Street, Brighton, BN1 1AN",
  shortAddress: "2 Boyce’s Street, BN1\u00a01AN",
  city: "Brighton", postcode: "BN1 1AN", website: "https://www.oculist.pub/",
  lat: 50.8222527, lng: -0.1439719,
  weekly: "https://www.oculist.pub/drinks-deals-brighton",
  students: "https://www.oculist.pub/student-drinks-deals-brighton",
} as const;

// The club at numbers 3-5 and the pub at number 6 have separate menus.
export const roxy = {
  id: "venue-uk-n2993795433", osmId: "node/2993795433",
  name: "The Roxy", address: "3-5, Rathbone Place, London, W1T 1HJ",
  shortAddress: "3-5 Rathbone Place, W1T\u00a01HJ",
  city: "London", postcode: "W1T 1HJ", website: "https://theroxy.co.uk/",
  lat: 51.5166249, lng: -0.1330659,
  checkedAt: "2026-12-27T04:45:47.903Z", publisher: "theroxy.co.uk",
  menu: "https://www.theroxy.co.uk/food-and-drink",
} as const;

// Both operators confirm the street and postcode. Neither map object
// supplied a website. Stop the import if a later snapshot supplies one.
export const acapulco = {
  id: "venue-uk-w566220179", osmId: "way/566220179", name: "Acapulco",
  address: "3, Waterhouse Street, Halifax, HX1 1XX", shortAddress: "3 Waterhouse Street, HX1\u00a01XX",
  city: "Halifax", postcode: "HX1 1XX", lat: 53.7237196, lng: -1.8620274,
  sourceWebsite: null, website: "https://acapulcohalifax.com/", checkedAt: "2026-12-27T06:44:22.009Z",
} as const;

export const cruz = {
  id: "venue-uk-n5832926287", osmId: "node/5832926287", name: "Cruz 101",
  address: "101, Princess Street, Manchester, M1 6DD", shortAddress: "101 Princess Street, M1\u00a06DD",
  city: "Manchester", postcode: "M1 6DD", lat: 53.4771968, lng: -2.239319,
  sourceWebsite: null, website: "https://www.cruz101.com/", checkedAt: "2026-12-27T06:44:26.813Z",
} as const;

// Neither map record supplied a website. The operator must name the same branch.
export const axm = {
  id: "venue-uk-n5318342497", osmId: "node/5318342497", name: "AXM",
  address: "90, Glassford Street, Glasgow, G1 1UR", shortAddress: "90 Glassford Street, G1\u00a01UR",
  city: "Glasgow", postcode: "G1 1UR", lat: 55.8595223, lng: -4.2484725,
  sourceWebsite: null, website: "https://axmclubglasgow.com/axm/", checkedAt: "2026-12-27T08:55:32.432Z",
} as const;

export const tropicana = {
  id: "venue-uk-n9209792498", osmId: "node/9209792498",
  name: "Club Tropicana Aberdeen", sourceName: "Club Tropicana",
  address: "70, Chapel Street, Aberdeen, AB10 1SN", shortAddress: "70 Chapel Street, AB10\u00a01SN",
  city: "Aberdeen", postcode: "AB10 1SN", lat: 57.1455805, lng: -2.1097788,
  sourceWebsite: null, website: "https://tropicanaaberdeen.co.uk/", checkedAt: "2026-12-27T08:55:35.105Z",
} as const;

export const legacyLounge = {
  id: "venue-uk-n6871293504", osmId: "node/6871293504", name: "Legacy Lounge",
  address: "44, Cambrian Road, Newport, NP20 1GA", shortAddress: "44 Cambrian Road, NP20\u00a01GA",
  city: "Newport", postcode: "NP20 1GA", lat: 51.5890164, lng: -2.9975617,
  sourceWebsite: null, website: "https://legacynewport.co.uk/", checkedAt: "2026-12-27T09:46:39.631Z",
} as const;

// The operator and Plymouth's premises register give number 11. Keep the
// original map values as identity checks, separate from the neighbouring pub.
export const outOutIbiza = {
  id: "venue-uk-w1206221413", osmId: "way/1206221413", name: "Out Out Ibiza",
  sourceName: "Out out Ibiza", sourceAddress: "10, Parade, Plymouth, PL1 2JL",
  address: "11 The Parade, Plymouth, PL1 2JL", shortAddress: "11 The Parade, PL1\u00a02JL",
  city: "Plymouth", postcode: "PL1 2JL", lat: 50.3683511, lng: -4.1360018,
  sourceWebsite: null, website: "https://outoutibiza.com/", checkedAt: "2026-12-27T09:48:00.787Z",
} as const;

export const electrik = {
  id: "venue-uk-w1247828048", osmId: "way/1247828048",
  name: "Electrik Warehouse", sourceName: "ELECTRIK WAREHOUSE", city: "Liverpool",
  address: "16, Wood Street, Liverpool, L1 4AQ", shortAddress: "16 Wood Street, L1\u00a04AQ",
  postcode: "L1 4AQ", lat: 53.4037858, lng: -2.9811948,
  sourceWebsite: null, website: "https://www.electrikliverpool.co.uk/", checkedAt: "2026-12-27T10:40:29.669Z",
} as const;

export const closet = {
  id: "venue-uk-w1041627288", osmId: "way/1041627288", name: "The Closet", city: "Weymouth",
  address: "38a, Maiden Street, Weymouth, DT4 8BA", shortAddress: "38a Maiden Street, DT4\u00a08BA",
  postcode: "DT4 8BA", lat: 50.6078532, lng: -2.4540851,
  sourceWebsite: null, website: "https://closetweymouth.co.uk/", checkedAt: "2026-12-27T10:49:45.281Z",
} as const;

export const casinoRooms = {
  id: "venue-uk-n159280620", osmId: "node/159280620", name: "Casino Rooms", city: "Rochester",
  sourceName: "Aaron P Stone's Casino Rooms", operator: "Aaron P Stones Group",
  address: "Blue Boar Lane, ME1 1PD", shortAddress: "Blue Boar Lane, ME1\u00a01PD",
  postcode: "ME1 1PD", lat: 51.3877615, lng: 0.5065673,
  sourceWebsite: null, website: "https://www.casinoroomsnightclub.net/", checkedAt: "2026-12-27T10:40:02.500Z",
} as const;

export const chemistry = {
  id: "venue-uk-w145609322", osmId: "way/145609322", name: "Club Chemistry", city: "Canterbury",
  address: "15, Station Road East, Canterbury, CT1 2RB", shortAddress: "15 Station Road East, CT1\u00a02RB",
  postcode: "CT1 2RB", lat: 51.2744158, lng: 1.076881,
  sourceWebsite: null, website: "https://www.clubchemistry.co.uk/events/", checkedAt: "2026-12-27T10:41:07.275Z",
} as const;

export const orangeRooms = {
  id: "venue-uk-n59740821", osmId: "node/59740821", name: "Orange Rooms", city: "Southampton",
  address: "Vernon Walk, Southampton, SO15 2EJ", shortAddress: "Vernon Walk, SO15\u00a02EJ",
  postcode: "SO15 2EJ", lat: 50.912324, lng: -1.4048315,
  sourceWebsite: null, website: "https://www.orangerooms.co.uk/", checkedAt: "2026-12-27T10:45:08.968Z",
} as const;

export const reviewedClubs = [
  musicHall, oculist, roxy, ...regionalClubMenus, holborn, acapulco, cruz, axm, tropicana, akademia,
  legacyLounge, outOutIbiza, ...independentClubMenus,
  electrik, closet, casinoRooms, chemistry, orangeRooms,
] as const;
export const clubMenus = reviewedClubs.filter((club) => "menu" in club);
const menuUrls = new Set<unknown>(clubMenus.map((club) => club.menu));

export function isClubMenuSource(url: unknown) {
  return menuUrls.has(url);
}

const byId = new Map<unknown, (typeof reviewedClubs)[number]>(reviewedClubs.map((club) => [club.id, club]));

export function reviewedBaseClub(id: unknown) {
  return byId.get(id);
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
  const club = reviewedBaseClub(row.venueId);
  if (!club || !("menu" in club) || row.name !== club.name || row.sourceUrl !== club.menu ||
      row.publisher !== club.publisher || row.lane !== "site-harvest" ||
      row.menuOnly !== true || row.priceColumn !== undefined) return false;
  const size = row.servingSize;
  if (club === holborn) return holbornServing(row);
  if (club === akademia) return akademiaServing(row);
  if ("edition" in club) return regionalClubServing(club, row);
  if (club === roxy) return roxyServing(row.category, size);
  if (club !== musicHall) return independentClubServing(row);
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

function roxyServing(category: unknown, size: unknown): boolean {
  switch (category) {
    case "beer":
      return size === "Pint" || size === "Half pint" || size === "Bottle";
    case "other":
      return size === "Bottle";
    case "wine":
      return size === "Bottle" || size === "Glass" || size === "Not stated";
    case "cocktail":
      return size === "Cocktail" || size === "Pitcher" || size === "Not stated";
    case "alcohol-free":
      return size === "Mocktail" || size === "Double with regular mixer" || size === "Not stated";
    case "vodka":
      return size === "25ml single with mixer" || size === "50ml double with mixer";
    default:
      return false;
  }
}

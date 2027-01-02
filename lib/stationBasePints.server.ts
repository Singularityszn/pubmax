import "server-only";

import { pintObservationTime } from "@/lib/comparablePint.mjs";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { isStatedLivePintBundleRow } from "@/lib/priceRowEligibility.mjs";
import { STATION_RADIUS_METRES, type GuidePoint } from "@/lib/stationPages";
import { lookupUkBasePubs } from "@/lib/ukBaseIndex";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { authoritativeBundleRows } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { isPublicRankablePub } from "@/lib/venueKindFilters";

// Reviewed station links. The national map owns the identities and figures.
// Do not promote these records into the curated London index. A quiet guide
// adds the pubs that stationMapPubs finds by rule.
const reviewed: Readonly<Record<string, readonly string[]>> = {
  "Acton Main Line": ["venue-uk-n288353870"],
  "Alperton": ["venue-uk-n1765203848"],
  "Anerley": ["venue-uk-w376224323"],
  "Brentwood": ["venue-uk-n1693229102", "venue-uk-n4636003065"],
  "Bushey": ["venue-uk-w1019811174", "venue-uk-w1019815596", "venue-uk-w1326139010"],
  "Carpenders Park": ["venue-uk-n301122101"],
  "Chesham": ["venue-uk-n87882643", "venue-uk-w1187849958"],
  "Eastcote": ["venue-uk-w586117496"],
  "Epping": ["venue-uk-w490745333"],
  "Gidea Park": ["venue-uk-w1296576040"],
  "Hainault": ["venue-uk-w202989797"],
  "Hanger Lane": ["venue-uk-n1765203848", "venue-uk-n12077358666"],
  "Heathrow Terminals 2 and 3": ["venue-uk-n4525422451"],
  "Ilford": ["venue-uk-w1153632684", "venue-uk-w1135278013"],
  "Northolt": ["venue-uk-w222915078"],
  "Northwood Hills": ["venue-uk-n13017760979"],
  "Park Royal": ["venue-uk-n12077358666"],
  "Pinner": ["venue-uk-w623115300"],
  "Ruislip Gardens": ["venue-uk-w317438415", "venue-uk-w586106993"],
  "Seven Kings": ["venue-uk-w1156329852"],
  "South Ruislip": ["venue-uk-w317438415", "venue-uk-w586106993"],
  "Southall": ["venue-uk-n3217265638"],
  "Stanmore": ["venue-uk-n672510074"],
  "Theobalds Grove": ["venue-uk-w595124545"],
  "Theydon Bois": ["venue-uk-w885138737"],
  "Upminster": ["venue-uk-w316038850", "venue-uk-w406074332"],
  "Upminster Bridge": ["venue-uk-w406074332", "venue-uk-n269203844"],
  "Watford High Street": ["venue-uk-w1019811174", "venue-uk-n1586998347", "venue-uk-n270603553", "venue-uk-w626872287"],
  "West Drayton": ["venue-uk-w900831933"],
  "West Harrow": ["venue-uk-n896383686"],
};

export async function stationBasePints(station: GuidePoint, found: readonly UkBasePub[] = [], withinMetres = STATION_RADIUS_METRES) {
  const listed = new Map(found.filter((pub) => pub.listedPint).map((pub) => [pub.id, pub]));
  const unread = (reviewed[station.name] ?? []).filter((id) => !listed.has(id));
  const ids = [...unread, ...listed.keys()];
  if (!ids.length) return [];
  const [pubs, bundle] = await Promise.all([lookupUkBasePubs(unread), ukPriceBundleReader()]);
  // A guide built without these prices would name the wrong cheapest pint for an hour, so keep the last good page.
  if (bundle.status !== "ready" || unread.some((id) => pubs.get(id)?.status === "unavailable")) throw new Error("station pints: a price read is unavailable");

  return ids.flatMap((id) => {
    const lookup = pubs.get(id);
    const pub = listed.get(id) ?? (lookup?.status === "ready" ? lookup.pub : null);
    if (!pub || pub.id !== id || pub.curatedVenueId || pub.unnamed || !isPublicRankablePub(pub) || !pub.listedPint) return [];
    const distanceMetres = haversineMeters(station.lat, station.lng, pub.lat, pub.lng);
    if (!Number.isFinite(distanceMetres) || distanceMetres > withinMetres) return [];

    // Never borrow a drink label from a different serving, listing or day.
    const [pence, day] = pub.listedPint;
    const row = authoritativeBundleRows(bundle.rowsFor(id)).find((item) =>
      item.venueId === id && item.standing === "listed" && isStatedLivePintBundleRow(item)
      && item.priceGbp === pence / 100 && item.observedAt.slice(0, 10) === day
      && pintObservationTime(item.observedAt) !== null && item.publisher?.trim()
      && item.sourceUrl && item.drinkLabel?.trim());
    if (!row?.drinkLabel || !row.publisher) return [];
    return [{
      venue: pub,
      price: row.priceGbp,
      distanceMetres,
      street: false,
      evidence: {
        drinkLabel: formatDrinkTagName(row.drinkLabel), servingSize: "Pint", observedAt: row.observedAt,
        priceGbp: row.priceGbp, publisher: { label: row.publisher, url: row.sourceUrl }, sourceKind: "listed" as const,
      },
    }];
  }).sort((a, b) => a.price - b.price || a.venue.name.localeCompare(b.venue.name));
}

// One pub OpenStreetMap maps twice: a node for the pub and a way for its
// building, both tagged amenity=pub under the same name. Shipped as two rows,
// they draw two pins and the NHLE join lists the building under both. The base
// layer ships the node, the object that marks the pub itself, and the way's
// `venue-uk-*` id is recorded as an alias of the node's
// (scripts/lib/ukBaseVenueIdAliases.mjs), so an id stored under it still lands
// on the same pub.

import { haversineMeters, normalizeVenueIdentityName } from "./venueCanonicalization.mjs";

// The same radius a redrawn pub keeps its id within: a node can sit at the
// door while the way's point is the centre of a large building.
const TWIN_METERS = 50;

const isNodeRef = (ref) => ref.startsWith("n");

// Reviewed pairs whose building uses a different trading name. FSA business
// records 359013, 97775, 121642, 1195912 and 1065626 identify these pubs.
// Keep the exact refs and both names. "Inn" and "Hotel" matter elsewhere.
const REVIEWED = [
  ["n4713198200", "The Commercial", "w334252380", "The Commerical"],
  ["n2999937288", "The Bell", "w1411163287", "The Bell Inn"],
  ["n2346543034", "Peacock", "w1564972045", "The Peacock Inn"],
  ["n412832664", "Swan, Rowberrow", "w1160886593", "The Swan Inn, Rowberrow"],
  // Warlingham: the node links to the Vintage Inns branch at the way’s 309 Farleigh Road, CR6 9EL.
  ["n90322956", "The Harrow", "w1253959956", "The Harrow Inn"],
  ["n977661486", "Kings Arms Hotel", "w827852197", "King's Arms"],
];

// The drink pack has bars that are absent from the pub pack. Do not run a
// proximity join across both packs. Only these bar objects have a reviewed
// second marker. The older menu stays at its original position.
export function reviewedBarTwins(pubs, bars) {
  const twins = new Map();
  const barById = new Map(bars.map((bar) => [bar.osmId, bar]));
  const match = (place, name, lat, lng, address = null) =>
    place?.name === name && place.lat === lat && place.lng === lng && (place.address || null) === address;

  // The old pub way was already an alias of the same node before its tag changed to bar.
  if (match(barById.get("way/1455853928"), "Mc Kennas Bar", 54.8457382, -6.6754629) &&
      match(pubs.find((pub) => pub.osmId === "node/12021280495"), "Mc Kennas Bar", 54.8457857, -6.6753599)) {
    twins.set("w1455853928", "n12021280495");
  }
  // FHRS 1283371. Keep the owner's address. The two tags disagree on the postcode.
  if (match(barById.get("way/533780746"), "The Boneyard", 54.5933982, -5.931868, "29, Bedford Street, Belfast, BT2 7EJ") &&
      match(barById.get("node/9979619586"), "The Boneyard", 54.5932643, -5.931578, "29-33, Bedford Street, Belfast, BT2 7GE")) {
    twins.set("w533780746", "n9979619586");
  }
  // The venue's website covers numbers 369 and 370. The opening hours differ.
  const circle = barById.get("node/14310603531");
  if (match(circle, "Circle13", 51.5390741, -0.0581059) && circle.website === "https://www.circle13.uk/" &&
      match(barById.get("node/13965587101"), "circle13", 51.5391742, -0.0583191, "370, Helmsley Place, London, E8 3SB")) {
    twins.set("n14310603531", "n13965587101");
  }
  // The Belfast branch's priced building and the newer marker share the same map point.
  const marker = barById.get("node/14455787093");
  const building = barById.get("way/715434659");
  const name = "Revolución de Cuba";
  if (match(marker, name, 54.5979103, -5.9281353) && marker.brand === name &&
      match(building, name, 54.5979147, -5.9281372, "25-39, Arthur Street, Belfast, BT1 4GD") && building.brand === name) {
    twins.set("n14455787093", "w715434659");
  }
  return twins;
}

// The independent branch website and the Leeds menu both give 3 Brewery Place.
export function reviewedLeedsOwner(pub, curatedVenues) {
  if (pub.osmId !== "node/14315970253" || pub.name !== "Brewery Wharf Tavern" ||
      pub.website !== "https://brewerywharftavern.co.uk/" || pub.lat !== 53.7939115 || pub.lng !== -1.537807) return null;
  const owner = curatedVenues.find((venue) => venue.id === "venue-lds-18i7pnx");
  return owner?.name === pub.name && owner.lat === 53.793903 && owner.lng === -1.537741 ? owner.id : null;
}

export function reviewedOsmTwins(byRef) {
  const twins = new Map();
  for (const [nodeRef, pubName, wayRef, buildingName] of REVIEWED) {
    const pin = byRef.get(nodeRef);
    const building = byRef.get(wayRef);
    if (pin?.name !== pubName || building?.name !== buildingName) continue;
    if (![pin.lat, pin.lng, building.lat, building.lng].every(Number.isFinite)) continue;
    if (haversineMeters(pin.lat, pin.lng, building.lat, building.lng) <= 25) twins.set(wayRef, nodeRef);
  }
  // Two pins 2 m apart share the pub's own website at 3 Brewery Place.
  // Only this pair of nodes can collapse. Leave other adjacent bars intact.
  const pub = byRef.get("n14315970253");
  const other = byRef.get("n14344888201");
  if (pub?.name === "Brewery Wharf Tavern" && other?.name === pub.name &&
      [pub.lat, pub.lng, other.lat, other.lng].every(Number.isFinite) &&
      haversineMeters(pub.lat, pub.lng, other.lat, other.lng) < 3) {
    twins.set("n14344888201", "n14315970253");
  }
  // The two ways give the same BS31 2SD address and weekly hours. Keep
  // the pub building that carries the official website.
  const site = byRef.get("w175423120");
  const charlton = byRef.get("w294936601");
  if (site?.name === "The Charlton" && charlton?.name === site.name &&
      site.address === "Longmeadow Road, Bristol, BS31 2SD" && charlton.address === site.address &&
      [site.lat, site.lng, charlton.lat, charlton.lng].every(Number.isFinite) &&
      haversineMeters(site.lat, site.lng, 51.4062076, -2.5107836) < 1 &&
      haversineMeters(charlton.lat, charlton.lng, 51.4063106, -2.5107903) < 1) {
    twins.set("w175423120", "w294936601");
  }
  return twins;
}

/**
 * Merge every way or relation row into the nearest node row under the same
 * name within 50 m. The node keeps its own address and owner and takes the
 * way's where it has none. Rows are `[osmRef, name, address, lat, lng,
 * curatedVenueId]`; the order of the rows that remain is kept.
 *
 * @param {ReadonlyArray<ReadonlyArray<unknown>>} rows
 * @returns {{ rows: unknown[][], twins: Map<string, string> }} `twins` maps each merged-away ref to its node's ref
 */
export function mergeOsmTwins(rows) {
  const nodesByName = new Map();
  const byRef = new Map(rows.map(row => [String(row[0]), {
    name: row[1], address: row[2], lat: row[3], lng: row[4], row,
  }]));
  const reviewed = reviewedOsmTwins(byRef);
  for (const row of rows) {
    const name = normalizeVenueIdentityName(row[1]);
    if (!name || !isNodeRef(String(row[0]))) continue;
    nodesByName.set(name, [...(nodesByName.get(name) ?? []), row]);
  }

  const twins = new Map();
  const merged = new Map();
  for (const row of rows) {
    const ref = String(row[0]);
    const name = normalizeVenueIdentityName(row[1]);
    const reviewedNode = byRef.get(reviewed.get(ref))?.row;
    if (!name || (isNodeRef(ref) && !reviewedNode)) continue;
    const candidates = reviewedNode ? [reviewedNode] : (nodesByName.get(name) ?? []).filter(
      (candidate) => !reviewed.has(String(candidate[0])),
    );
    let node = null;
    let nearest = Number.POSITIVE_INFINITY;
    for (const candidate of candidates) {
      const metres = haversineMeters(Number(row[3]), Number(row[4]), Number(candidate[3]), Number(candidate[4]));
      if (metres <= TWIN_METERS && metres < nearest) {
        nearest = metres;
        node = candidate;
      }
    }
    if (!node) continue;
    twins.set(ref, String(node[0]));
    const kept = merged.get(node) ?? [...node];
    if (!kept[2]) kept[2] = row[2];
    if (!kept[5]) kept[5] = row[5];
    merged.set(node, kept);
  }

  return {
    rows: rows.filter((row) => !twins.has(String(row[0]))).map((row) => merged.get(row) ?? [...row]),
    twins,
  };
}

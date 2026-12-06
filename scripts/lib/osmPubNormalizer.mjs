/**
 * Canonical normalizer for raw OpenStreetMap pub/bar elements.
 *
 * City, London borough, and UK-wide seed builders consume this module so field
 * retention cannot drift between data packs.
 */

/**
 * The locality OSM states for a pub, in the order the UK place index already
 * reads them (scripts/lib/ukPlaceIndex.mjs). This is the pub's OWN word for
 * where it is, so a pack covering more than one town can label each pin with
 * its town instead of the pack's name. Null when OSM states none — never
 * guessed from the postcode or from which pack found the pub.
 *
 * @param {Record<string, string> | undefined} tags
 */
function readLocality(tags) {
  if (!tags) return null;
  for (const key of ["addr:city", "addr:town", "addr:village", "addr:place", "addr:suburb"]) {
    const value = typeof tags[key] === "string" ? tags[key].trim() : "";
    if (value) return value;
  }
  return null;
}

/**
 * @param {Record<string, string> | undefined} tags
 * @param {string | null} fallbackCity
 */
function buildAddress(tags, fallbackCity) {
  if (!tags) return fallbackCity;
  const parts = [];
  if (tags["addr:housenumber"]) parts.push(tags["addr:housenumber"]);
  if (tags["addr:street"]) parts.push(tags["addr:street"]);
  const city = tags["addr:city"] || fallbackCity;
  if (city) parts.push(city);
  if (tags["addr:postcode"]) parts.push(tags["addr:postcode"]);
  return parts.join(", ") || fallbackCity;
}

/**
 * Keep every `smoking` and `smoking:*` tag verbatim. OSM uses values such as
 * `outside`, `isolated`, and `separated`, so reducing these to a boolean would
 * discard information needed by a future filter.
 *
 * @param {Record<string, string>} tags
 */
function collectSmokingTags(tags) {
  const smoking = {};
  for (const [key, value] of Object.entries(tags)) {
    if (key === "smoking" || key.startsWith("smoking:")) smoking[key] = value;
  }
  return Object.keys(smoking).length > 0 ? smoking : null;
}

const CONTACT_TAG = /^(source:)?(contact:)?(phone|email|mobile|fax|telephone|whatsapp)(:.*)?$/;

/**
 * An Overpass response without the phone, email and similar contact tags. The
 * app carries no pub contact, so no committed OSM file holds one.
 *
 * @param {any} raw
 */
export function withoutContactTags(raw) {
  if (!Array.isArray(raw?.elements)) return raw;
  return {
    ...raw,
    elements: raw.elements.map((element) => {
      if (!element?.tags) return element;
      const tags = Object.fromEntries(Object.entries(element.tags).filter(([key]) => !CONTACT_TAG.test(key)));
      return { ...element, tags };
    }),
  };
}

/**
 * @param {any} element raw Overpass node/way with tags and coordinates
 * @param {{ fallbackCity?: string | null }} [options]
 * @returns {Record<string, unknown> | null}
 */
export function normalizeOsmPubElement(element, { fallbackCity = null } = {}) {
  const tags = element?.tags ?? {};
  const name = typeof tags.name === "string" ? tags.name.trim() : "";
  if (!name) return null;

  const lat = Number(element.lat ?? element.center?.lat);
  const lng = Number(element.lon ?? element.center?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  return {
    osmId: `${element.type}/${element.id}`,
    name,
    amenity: typeof tags.amenity === "string" ? tags.amenity : null,
    lat,
    lng,
    address: buildAddress(tags, fallbackCity),
    locality: readLocality(tags),
    postcode: tags["addr:postcode"] || null,
    website: tags.website || tags["contact:website"] || null,
    openingHours: tags.opening_hours || null,
    brewery: tags.brewery || null,
    operator: tags.operator || null,
    outdoorSeating: tags.outdoor_seating === "yes",
    smoking: collectSmokingTags(tags),
    cuisine: tags.cuisine || null,
    wikidata: tags.wikidata || null,
    wikipedia: tags.wikipedia || null,
  };
}

/**
 * A pub OSM maps with a location and no `name` tag. `normalizeOsmPubElement`
 * drops it, rightly, for every pack that lists a pub by name. The UK base layer
 * still draws it as a bare pin (lib/ukBasePubs.ts), so this keeps only what a
 * pin and its sheet need: the stable OSM id, the position and an address when
 * OSM states one. Nothing here is a name, and none is invented.
 *
 * Returns null for a named element (that is `normalizeOsmPubElement`'s), for an
 * element that is not `amenity=pub`, and for one with no usable position.
 *
 * @param {any} element raw Overpass node/way with tags and coordinates
 * @returns {Record<string, unknown> | null}
 */
export function normalizeUnnamedOsmPubElement(element) {
  const tags = element?.tags ?? {};
  if (typeof tags.name === "string" && tags.name.trim()) return null;
  if (tags.amenity !== "pub") return null;

  const lat = Number(element.lat ?? element.center?.lat);
  const lng = Number(element.lon ?? element.center?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  return {
    osmId: `${element.type}/${element.id}`,
    amenity: "pub",
    lat,
    lng,
    address: buildAddress(tags, null),
    postcode: tags["addr:postcode"] || null,
  };
}

/**
 * Tags the work-spot vertical needs and a pub pack never carried. Kept as a
 * table so the UK venue pack and any later reader agree on what was retained,
 * and so a tag OSM does not state stays absent rather than becoming a guessed
 * default. `laptop` / `laptop_friendly` are not approved OSM keys, so they are
 * read only when a mapper has stated one.
 */
const WORK_SPOT_TAGS = /** @type {const} */ ([
  ["internetAccess", "internet_access"],
  ["internetAccessFee", "internet_access:fee"],
  ["internetAccessSsid", "internet_access:ssid"],
  ["wheelchair", "wheelchair"],
  ["capacity", "capacity"],
  ["brand", "brand"],
  ["laptop", "laptop"],
  ["laptopFriendly", "laptop_friendly"],
  ["takeaway", "takeaway"],
  ["food", "food"],
  ["alcohol", "alcohol"],
]);

function readWorkSpotTags(tags) {
  /** @type {Record<string, string>} */
  const extra = {};
  for (const [field, key] of WORK_SPOT_TAGS) {
    const value = typeof tags[key] === "string" ? tags[key].trim() : "";
    if (value) extra[field] = value;
  }
  return extra;
}

/**
 * Normalize any OSM venue element the UK venue pack covers - a pub, a cafe, a
 * library, a coworking desk - onto the pub contract plus the work-spot tags.
 *
 * The pub fields are produced by `normalizeOsmPubElement` itself rather than
 * restated here, so a pub row from this function and a pub row from the pub
 * pack cannot drift. `kind` and `taxonomyKey` are what the caller decided the
 * element is; this function never guesses them from the tags.
 *
 * @param {any} element raw Overpass node/way with tags and coordinates
 * @param {{ kind: string, taxonomyKey: string, fallbackCity?: string | null }} options
 * @returns {Record<string, unknown> | null}
 */
export function normalizeOsmVenueElement(element, { kind, taxonomyKey, fallbackCity = null }) {
  const base = normalizeOsmPubElement(element, { fallbackCity });
  if (!base) return null;
  const tags = element?.tags ?? {};
  return {
    ...base,
    kind,
    taxonomyKey,
    shop: typeof tags.shop === "string" ? tags.shop : null,
    tourism: typeof tags.tourism === "string" ? tags.tourism : null,
    office: typeof tags.office === "string" ? tags.office : null,
    ...readWorkSpotTags(tags),
  };
}

/**
 * The facts a pub sheet prints from OpenStreetMap, each kept as the verbatim
 * tag value. A field lists its keys in order of preference, so `contact:*`
 * wins over the older bare key. A tag OSM does not state stays absent: a
 * missing `dog` is not "no dogs", and nothing here becomes a default.
 *
 * These fields are written to their own ODbL pack
 * (`scripts/build_osm_pub_facts.mjs`), never into a pack under another
 * licence, so OSM's share-alike stays inside that file.
 */
export const OSM_PUB_FACT_TAGS = /** @type {const} */ ([
  ["openingHours", ["opening_hours"]],
  ["hoursCheckDate", ["check_date:opening_hours"]],
  ["checkDate", ["check_date"]],
  ["wheelchair", ["wheelchair"]],
  ["liveSport", ["live_sport"]],
  ["outdoorSeating", ["outdoor_seating"]],
  ["beerGarden", ["beer_garden"]],
  ["realAle", ["real_ale"]],
  ["dog", ["dog"]],
  ["menuUrl", ["website:menu"]],
  ["facebook", ["contact:facebook", "facebook"]],
  ["instagram", ["contact:instagram", "instagram"]],
  ["twitter", ["contact:twitter", "twitter"]],
  ["operator", ["operator"]],
  ["brand", ["brand"]],
  ["brewery", ["brewery"]],
]);

/** Fields that date the others and state nothing about the pub on their own. */
const OSM_PUB_FACT_DATE_FIELDS = new Set(["hoursCheckDate", "checkDate"]);

/**
 * The OSM pub facts one element states, or null when it states none. A check
 * date alone is not a fact, so an element with only a date returns null.
 *
 * @param {Record<string, unknown> | undefined} tags
 * @returns {Record<string, string> | null}
 */
export function readOsmPubFacts(tags) {
  if (!tags) return null;
  /** @type {Record<string, string>} */
  const facts = {};
  let stated = false;
  for (const [field, keys] of OSM_PUB_FACT_TAGS) {
    for (const key of keys) {
      const value = typeof tags[key] === "string" ? tags[key].trim() : "";
      if (!value) continue;
      facts[field] = value;
      if (!OSM_PUB_FACT_DATE_FIELDS.has(field)) stated = true;
      break;
    }
  }
  return stated ? facts : null;
}

/**
 * Sort normalized OSM pubs by stable geographic and identity keys.
 *
 * @param {Array<Record<string, any>>} pubs
 */
export function sortOsmPubs(pubs) {
  pubs.sort(
    (a, b) =>
      a.lat - b.lat ||
      a.lng - b.lng ||
      String(a.name).localeCompare(String(b.name)) ||
      String(a.osmId).localeCompare(String(b.osmId)),
  );
  return pubs;
}

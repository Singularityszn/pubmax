import { comparablePint, isPintServingField, pintObservationTime } from "./comparablePint.mjs";
import { isHttpUrl } from "./httpUrl.mjs";
import { priceRowReadDay } from "./priceReadDay.mjs";
import { isLivePintBundleRow } from "./priceRowEligibility.mjs";

export function applySlimListingPrices(slim, bundleRows, now = Date.now()) {
  const unpriced = new Map(slim.filter((row) => row.cheapestPrice === null).map((row) => [row.id, row]));
  const held = new Map();
  for (const row of bundleRows) {
    const venue = unpriced.get(row?.venueId);
    if (!venue || row.standing !== "listed" || (row.lane !== "listing-site" && row.lane !== "site-harvest")) continue;
    if (!isPintServingField(row.servingSize) || !isLivePintBundleRow(row)) continue;
    if (typeof row.drinkLabel !== "string" || !row.drinkLabel.trim() || !isHttpUrl(row.sourceUrl)) continue;
    const price = {
      cheapestPrice: row.priceGbp,
      cheapestPint: row.drinkLabel,
      measure: "pint",
      priceSource: row.publisher,
    };
    if (comparablePint(price) === null) continue;
    const read = pintObservationTime(row.observedAt, now) ?? Number.NEGATIVE_INFINITY;
    const current = held.get(venue);
    if (current && (read < current.read || (read === current.read && row.priceGbp >= current.priceGbp))) continue;
    held.set(venue, { read, priceGbp: row.priceGbp });
    if (Number.isFinite(read)) price.priceObservedAt = priceRowReadDay({ scraped_at_values: row.observedAt });
    Object.assign(venue, price);
  }
}

const PINT_URL_PREFIX = "https://www.pint-prices.com/pub/";
/** A listing pint's drink, publisher and day, when the pin may carry them as table indexes. */
function listingPintStrings(row) {
  const fields = [row.cheapestPint, row.priceSource, row.priceObservedAt];
  return !row.fairPint && row.measure === "pint" && fields.every((value) => typeof value === "string")
    ? fields : null;
}

/** Repeated evidence is cell metadata. Each venue retains one exact observation. */
export function compactFairPintPayload(pins) {
  const strings = [];
  const stringIndex = new Map();
  const intern = (value) => {
    if (!stringIndex.has(value)) stringIndex.set(value, strings.push(value) - 1);
    return stringIndex.get(value);
  };
  const dates = [...new Set(pins.flatMap((pin) => typeof pin.fairPint?.[2] === "string" ? [pin.fairPint[2]] : []))];
  const prefix = pins.filter((pin) => typeof pin.fairPint?.[1] === "string" && pin.fairPint[1].startsWith(PINT_URL_PREFIX)).length >= 2 ? PINT_URL_PREFIX : null;
  const estimateTimes = [...new Set(pins.flatMap((pin) => localEstimateTuple(pin.estimate) ? [pin.estimate.computedAt] : []))];
  const estimateTime = estimateTimes.length === 1 ? Date.parse(estimateTimes[0]) : null;
  const rows = pins.map((pin) => {
    const row = { ...pin };
    if ("borough" in row) { row.b = row.borough !== null && row.borough === row.locality ? 0 : row.borough; delete row.borough; }
    const amenities = amenityBits(row.filterHints?.amenities);
    if (amenities !== null) row.filterHints = { ...row.filterHints, amenities };
    const local = estimateTime === null ? null : localEstimateTuple(row.estimate);
    if (local) { row.e = local; delete row.estimate; }
    const listing = listingPintStrings(pin);
    if (listing) {
      for (const field of ["cheapestPint", "measure", "priceSource", "priceObservedAt"]) delete row[field];
      return { ...row, lp: listing.map(intern) };
    }
    if (!pin.fairPint) return row;
    const [pence, url, date] = pin.fairPint;
    if (typeof url !== "string" || typeof date !== "string") return row;
    let flags = 0;
    if (row.priceSource === "Pint Prices") { delete row.priceSource; flags |= 1; }
    if (row.priceObservedAt === date.slice(0, 10)) { delete row.priceObservedAt; flags |= 2; }
    delete row.fairPint;
    let encoded = url;
    const suffix = typeof row.name === "string" ? "/" + encodeURIComponent(row.name) : "";
    if (suffix && encoded.endsWith(suffix)) { encoded = encoded.slice(0, -suffix.length); flags |= 4; }
    if (prefix && encoded.startsWith(prefix) && !encoded.includes(" ")) encoded = "~" + encoded.slice(prefix.length).replaceAll("%20", " ");
    return { ...row, fp: [pence, encoded, dates.indexOf(date), ...(flags === 3 ? [] : [flags])] };
  });
  return { rows, ft: dates.map((date) => Date.parse(date)), ...(prefix ? { fu: prefix } : {}), ...(estimateTime !== null ? { et: estimateTime } : {}), ...(strings.length > 0 ? { ls: strings } : {}) };
}
const AMENITY_KEYS = ["food", "cocktails", "beerGarden", "nonAlcoholic", "liveSports", "darts", "pool"];
/** Two bits per known amenity: present, then its value. */
function amenityBits(amenities) {
  if (!amenities || typeof amenities !== "object" || Array.isArray(amenities)) return null;
  const entries = Object.entries(amenities);
  if (entries.some(([key, value]) => !AMENITY_KEYS.includes(key) || typeof value !== "boolean")) return null;
  return entries.reduce((bits, [key, value]) => bits | ((value ? 3 : 1) << (AMENITY_KEYS.indexOf(key) * 2)), 0);
}
function expandAmenities(value) {
  const bits = value?.filterHints?.amenities;
  if (!Number.isInteger(bits)) return value;
  const amenities = Object.fromEntries(AMENITY_KEYS.flatMap((key, index) =>
    (bits >> (index * 2)) & 1 ? [[key, Boolean((bits >> (index * 2 + 1)) & 1)]] : []));
  return { ...value, filterHints: { ...value.filterHints, amenities } };
}
/** A median of recorded prices nearby, as `[pence, sample size, radius km]`. */
function localEstimateTuple(estimate) {
  const radius = /^nearby:(0\.8|2)$/.exec(estimate?.basis ?? "")?.[1];
  if (!radius || !Number.isFinite(estimate.priceGbp) || !Number.isInteger(estimate.sampleSize)
    || !Number.isFinite(Date.parse(estimate.computedAt))) return null;
  return [Math.round(estimate.priceGbp * 100), estimate.sampleSize, Number(radius)];
}
function expandLocalEstimate(value, metadata) {
  if (!value || typeof value !== "object" || !("e" in value)) return value;
  const { e, ...row } = value;
  const [pence, sampleSize, radius] = Array.isArray(e) ? e : [];
  if (!Number.isInteger(pence) || !Number.isInteger(sampleSize) || (radius !== 0.8 && radius !== 2)
    || typeof metadata?.et !== "number" || !Number.isFinite(metadata.et)) return row;
  return { ...row, estimate: { priceGbp: pence / 100, basis: `nearby:${radius}`, sampleSize, computedAt: new Date(metadata.et).toISOString() } };
}
function expandListingPint(value, metadata) {
  const { lp, ...row } = value;
  const [drink, publisher, day] = Array.isArray(lp) && lp.length === 3 && Array.isArray(metadata?.ls)
    ? lp.map((index) => (Number.isInteger(index) ? metadata.ls[index] : undefined)) : [];
  if (![drink, publisher, day].every((field) => typeof field === "string")) return row;
  return { ...row, cheapestPint: drink, measure: "pint", priceSource: publisher, priceObservedAt: day };
}
const fairPintDates = new WeakMap();
export function expandFairPintPin(value, metadata) {
  if (value && typeof value === "object" && "b" in value) {
    const { b, ...row } = value;
    value = { ...row, borough: b === 0 ? row.locality : b };
  }
  value = expandAmenities(expandLocalEstimate(value, metadata));
  if (value && typeof value === "object" && "lp" in value) return expandListingPint(value, metadata);
  if (!value || typeof value !== "object" || !("fp" in value) || !Array.isArray(value.fp)) return value;
  const { fp, ...row } = value;
  const [pence, encoded, index, flags = 3] = fp;
  const time = Array.isArray(metadata?.ft) && Number.isInteger(index) ? metadata.ft[index] : null;
  if (fp.length < 3 || fp.length > 4 || typeof encoded !== "string" || typeof time !== "number" || !Number.isFinite(time)
    || !Number.isInteger(flags) || flags < 0 || flags > 7) return row;
  let dates = fairPintDates.get(metadata);
  if (!dates) {
    dates = metadata.ft.map((value) => {
      if (typeof value !== "number" || !Number.isFinite(value)) return null;
      const stamp = new Date(value);
      return Number.isFinite(stamp.getTime()) ? stamp.toISOString() : null;
    });
    fairPintDates.set(metadata, dates);
  }
  const date = dates[index];
  if (typeof date !== "string") return row;
  let url = encoded;
  if (url.startsWith("~")) {
    if (typeof metadata?.fu !== "string") return row;
    url = metadata.fu + url.slice(1).replaceAll(" ", "%20");
  }
  if (flags & 4) {
    if (!("name" in row) || typeof row.name !== "string") return row;
    url += "/" + encodeURIComponent(row.name);
  }
  return { ...row, fairPint: [pence, url, date], ...(flags & 1 ? { priceSource: "Pint Prices" } : {}), ...(flags & 2 ? { priceObservedAt: date.slice(0, 10) } : {}) };
}

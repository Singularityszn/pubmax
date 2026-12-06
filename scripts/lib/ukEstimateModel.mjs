import { pintObservationTime } from "../../lib/comparablePint.mjs";
import { haversineKm } from "./geo.mjs";

const MIN_SAMPLE = 3;
// The station catchment first, then a wider walk. A walk's median needs more
// pubs, because one chain's cheapest ale beside two Guinness prices is noise.
const LOCAL_RADIUS_KM = 0.8;
const RADIUS_KM = 2;
const NEARBY_MIN_SAMPLE = 5;
// A price recorded within this distance is the pub itself under another id.
const OWN_SPOT_KM = 0.03;

function distanceKm(a, b) {
  return haversineKm(a.lat, a.lng, b.lat, b.lng);
}

function area(postcode) {
  return /^([A-Z]{1,2})\d[A-Z\d]?\s*\d[A-Z]{2}$/i.exec(String(postcode ?? "").trim())?.[1].toUpperCase() ?? null;
}

function locality(value) {
  return typeof value === "string" ? value.trim().toLocaleLowerCase("en-GB") : "";
}

function median(samples) {
  const values = samples.map((sample) => sample.priceGbp).sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return Math.round((values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2) * 100) / 100;
}

function gridKey(lat, lng) {
  return `${Math.floor(lat / 0.025)}:${Math.floor(lng / 0.05)}`;
}

function add(map, key, sample) {
  if (!key) return;
  const rows = map.get(key) ?? [];
  rows.push(sample);
  map.set(key, rows);
}

function newestThenCheapest(samples, now) {
  const read = (sample) => pintObservationTime(sample.observedAt, now) ?? Number.NEGATIVE_INFINITY;
  return samples.map((sample) => ({ sample, read: read(sample) }))
    .sort((a, b) => a.read === b.read ? a.sample.priceGbp - b.sample.priceGbp : b.read - a.read)
    .map(({ sample }) => sample);
}

export function buildUkEstimateModel(samples, now = Date.now()) {
  const seen = new Set();
  const grid = new Map();
  const localities = new Map();
  const areas = new Map();
  const recorded = [];
  for (const sample of newestThenCheapest(samples, now)) {
    if (!sample.id || seen.has(sample.id) || !Number.isFinite(sample.lat) || !Number.isFinite(sample.lng) ||
      !Number.isFinite(sample.priceGbp) || sample.priceGbp < 2 || sample.priceGbp > 12) continue;
    seen.add(sample.id);
    recorded.push(sample);
    add(grid, gridKey(sample.lat, sample.lng), sample);
    add(localities, locality(sample.locality), sample);
    add(areas, area(sample.postcode), sample);
  }
  const regions = [...areas].filter(([, rows]) => rows.length >= MIN_SAMPLE).map(([code, rows]) => ({
    code,
    rows,
    lat: rows.reduce((sum, row) => sum + row.lat, 0) / rows.length,
    lng: rows.reduce((sum, row) => sum + row.lng, 0) / rows.length,
    priceGbp: median(rows),
  })).sort((a, b) => a.code.localeCompare(b.code));
  const ukMedian = recorded.length >= MIN_SAMPLE ? median(recorded) : null;
  return (pub) => {
    if (!Number.isFinite(pub.lat) || !Number.isFinite(pub.lng)) return null;
    const nearby = [];
    const latCell = Math.floor(pub.lat / 0.025);
    const lngCell = Math.floor(pub.lng / 0.05);
    for (let lat = latCell - 1; lat <= latCell + 1; lat++) {
      for (let lng = lngCell - 1; lng <= lngCell + 1; lng++) {
        for (const sample of grid.get(`${lat}:${lng}`) ?? []) {
          const distance = distanceKm(pub, sample);
          if (sample.id !== pub.id && distance > OWN_SPOT_KM && distance <= RADIUS_KM) nearby.push(sample);
        }
      }
    }
    const local = nearby.filter((sample) => distanceKm(pub, sample) <= LOCAL_RADIUS_KM);
    if (local.length >= NEARBY_MIN_SAMPLE) return { priceGbp: median(local), basis: "nearby", sampleSize: local.length, detail: LOCAL_RADIUS_KM };
    if (nearby.length >= NEARBY_MIN_SAMPLE) return { priceGbp: median(nearby), basis: "nearby", sampleSize: nearby.length, detail: RADIUS_KM };
    const town = (localities.get(locality(pub.locality)) ?? []).filter((sample) => sample.id !== pub.id && distanceKm(pub, sample) <= 30);
    if (town.length >= MIN_SAMPLE) return { priceGbp: median(town), basis: "locality", sampleSize: town.length, detail: pub.locality.trim() };
    const postcodeArea = area(pub.postcode);
    const regional = (areas.get(postcodeArea) ?? []).filter((sample) => sample.id !== pub.id);
    if (regional.length >= MIN_SAMPLE) return { priceGbp: median(regional), basis: "postcode_area", sampleSize: regional.length, detail: postcodeArea };
    let nearest = null;
    for (const region of regions) {
      const rows = region.rows.filter((sample) => sample.id !== pub.id);
      if (rows.length < MIN_SAMPLE) continue;
      const distance = distanceKm(pub, region);
      if (!nearest || distance < nearest.distance) nearest = { region, rows, distance };
    }
    if (nearest) return {
      priceGbp: nearest.rows.length === nearest.region.rows.length ? nearest.region.priceGbp : median(nearest.rows),
      basis: "nearest_region", sampleSize: nearest.rows.length, detail: nearest.region.code,
    };
    const national = seen.has(pub.id) ? recorded.filter((sample) => sample.id !== pub.id) : recorded;
    if (national.length >= MIN_SAMPLE) return {
      priceGbp: national === recorded ? ukMedian : median(national),
      basis: "uk_median", sampleSize: national.length, detail: "UK",
    };
    return null;
  };
}

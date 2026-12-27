// Build runtime files and the freshness stamp from committed observations only. No network or new observation dates.
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { canonicalOsmId } from "../lib/harvestFold.ts";
import { unambiguousPlacesRecords } from "../lib/placesIdentity.ts";
import { isHarvestableOperatorUrl } from "../lib/harvest/sourcePolicy.ts";
import { PLACES_ENRICHMENT_STAMP, placesEnrichmentStamp, readPlacesEnrichmentPacks } from "./lib/placesEnrichmentStamp.mjs";

function removeIfPresent(file) {
  try {
    unlinkSync(file);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

function writeAtomic(file, content) {
  const bytes = Buffer.from(content);
  const current = lstatSync(file, { throwIfNoEntry: false });
  if (current?.isFile() && current.size === bytes.length) {
    try {
      if (readFileSync(file).equals(bytes)) return;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }

  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, bytes, { flag: "wx" });
    renameSync(temporary, file);
  } catch (error) {
    removeIfPresent(temporary);
    throw error;
  }
}

const root = process.cwd();
const packs = readPlacesEnrichmentPacks(root);
if (!packs.places_enrichment) throw new Error("Invalid Places enrichment pack");
const records = Object.values(packs).flatMap((pack) => pack.venues);
for (const row of records) {
  if (typeof row?.venueId !== "string" || !canonicalOsmId(row.venueId)
    || typeof row.googlePlaceId !== "string" || !/^[A-Za-z0-9_-]{10,}$/.test(row.googlePlaceId)) {
    throw new Error("Invalid Places enrichment identity");
  }
}
const rejected = JSON.parse(readFileSync(new URL("../data/places_identity_rejections.json", import.meta.url), "utf8"));
if (rejected.version !== 1 || !Array.isArray(rejected.rows) || rejected.rows.some((row) =>
  typeof row?.venueId !== "string" || !canonicalOsmId(row.venueId) || typeof row.googlePlaceId !== "string" || !/^[A-Za-z0-9_-]{10,}$/.test(row.googlePlaceId) || typeof row.reason !== "string" || !row.reason.trim())) {
  throw new Error("Invalid Places identity rejection");
}
const safeRecords = unambiguousPlacesRecords(records, rejected.rows);
const grouped = new Map();
for (const row of safeRecords) {
  const key = typeof row?.venueId === "string" ? canonicalOsmId(row.venueId) : null;
  if (!key || typeof row.googlePlaceId !== "string" || !/^[A-Za-z0-9_-]{10,}$/.test(row.googlePlaceId)) {
    throw new Error("Invalid Places enrichment identity");
  }
  const existing = grouped.get(key) ?? [];
  const same = existing.find((entry) => entry.googlePlaceId === row.googlePlaceId);
  if (!same) existing.push({ ...row });
  else {
    for (const [field, observation] of Object.entries(row)) {
      if (observation && typeof observation === "object" && observation.source === "google_places"
        && (!same[field] || Date.parse(observation.observedAt) > Date.parse(same[field].observedAt))) same[field] = observation;
    }
    if (Date.parse(row.observedAt) > Date.parse(same.observedAt)) same.observedAt = row.observedAt;
  }
  grouped.set(key, existing);
}
const directory = path.join(root, "data/generated/places_enrichment");
mkdirSync(directory, { recursive: true });
for (const [key, rows] of grouped) {
  for (const row of rows) {
    const website = row.websiteUri;
    if (typeof website?.value === "string" && website.value.startsWith("http://") && !isHarvestableOperatorUrl(website.value)) {
      row.websiteUri = { ...website, httpsVerification: "unverified", httpsVerificationReason: "source-policy-refused" };
    }
  }
  const file = path.join(directory, `${key.replace("/", "-")}.json`);
  writeAtomic(file, `${JSON.stringify(rows)}\n`);
}
for (const name of readdirSync(directory)) {
  if (/^(node|way|relation)-\d+\.json$/.test(name) && !grouped.has(name.slice(0, -5).replace("-", "/"))) removeIfPresent(path.join(directory, name));
}
const stamp = path.join(root, PLACES_ENRICHMENT_STAMP);
writeAtomic(stamp, `${JSON.stringify(placesEnrichmentStamp(packs), null, 2)}\n`);
console.log(`Places enrichment runtime files: ${grouped.size} identities, ${records.length} records`);

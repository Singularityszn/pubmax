import { readFileSync } from "node:fs";
import path from "node:path";

import { assertCurrentFamousVenueRows, canonicalFamousRows } from "@/scripts/build_slim_index.mjs";

const ROOT = path.resolve(__dirname, "..", "..");
const FAMOUS_DIR = path.join(ROOT, "data", "famous_venues");
const ALIASES_PATH = path.join(ROOT, "public", "data", "venue_id_aliases.json");
const SLIM_PATH = path.join(ROOT, "public", "data", "venues_slim.json");

/**
 * The clock the committed slim was built with. Counts in this suite follow it,
 * so a calendar day after the seed's expiresAt cannot turn the file red.
 */
function slimPayloadGeneratedAt(): Date {
  const payload = JSON.parse(readFileSync(SLIM_PATH, "utf8")) as { generatedAt?: string };
  const parsed = Date.parse(payload.generatedAt ?? "");
  if (!Number.isFinite(parsed)) {
    throw new Error("public/data/venues_slim.json must stamp generatedAt");
  }
  return new Date(parsed);
}

const PACK_FILES = ["bars.json", "late_food.json", "restaurants.json"] as const;

type FamousSeedRow = {
  id: string;
  kind: "bar" | "food" | "restaurant";
  observedAt: string;
  expiresAt: string;
};

function loadFamousSeedRows(): FamousSeedRow[] {
  return PACK_FILES.flatMap((file) =>
    JSON.parse(readFileSync(path.join(FAMOUS_DIR, file), "utf8")) as FamousSeedRow[],
  );
}

/** The first instant at which no seed row is current, whatever clock a build used. */
export function famousSeedLapsedAt(): Date {
  return new Date(Math.max(...loadFamousSeedRows().map((row) => Date.parse(row.expiresAt))));
}

function currentFamousVenueRows(asOf: Date = slimPayloadGeneratedAt()) {
  const aliases = JSON.parse(readFileSync(ALIASES_PATH, "utf8")).aliases;
  return canonicalFamousRows(assertCurrentFamousVenueRows(loadFamousSeedRows(), asOf), aliases) as FamousSeedRow[];
}

export function expectedSlimFamousCounts(asOf: Date = slimPayloadGeneratedAt()) {
  const rows = currentFamousVenueRows(asOf);
  return {
    bar: rows.filter((row) => row.kind === "bar").length,
    food: rows.filter((row) => row.kind === "food").length,
    restaurant: rows.filter((row) => row.kind === "restaurant").length,
    total: rows.length,
  };
}

export function currentFamousVenueIds(asOf: Date = slimPayloadGeneratedAt()) {
  return new Set(currentFamousVenueRows(asOf).map((row) => row.id));
}


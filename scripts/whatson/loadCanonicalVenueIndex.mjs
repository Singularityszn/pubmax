import { readFileSync } from "node:fs";
import path from "node:path";
import { buildVenueResolverIndex } from "./resolveVenueId.mjs";

/**
 * Load the canonical dataset for a refresh, then build the shared resolver index.
 * Webpack rewrites `new URL(..., import.meta.url)` into a URL shim that `fs` rejects,
 * so the server reads from the project root. lib/venueIndexTracing.mjs ships the file.
 */
export function loadCanonicalVenueIndex(root = process.cwd()) {
  const file = path.join(root, "public", "data", "pint_prices_app_dataset.json");
  const rows = JSON.parse(readFileSync(file, "utf8"));
  return buildVenueResolverIndex(Array.isArray(rows) ? rows : []);
}

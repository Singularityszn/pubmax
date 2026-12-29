import { buildClock } from "./lib/buildClock.mjs";
import { readFile, writeFile } from "node:fs/promises";
import { readWorkingTreeCommitSha, requireDataRevision } from "../lib/dataRevision.mjs";

process.env.NEXT_PUBLIC_SW_VERSION = requireDataRevision(process.env, { workingTreeSha: readWorkingTreeCommitSha() });
process.env.NODE_ENV = "production";
const { prepareLondonMapOpening } = await import("../lib/londonMapOpening.server.ts");
const { listEnabledCities } = await import("../lib/cities.ts");
const { cityMapOpeningLayers } = await import("../lib/cityMapOpening.ts");
const { guessedCoreShardUrl } = await import("../lib/mapDataRevision.ts");
const { rowsFromSlimPayload } = await import("../lib/slimPayload.ts");
const opening = await prepareLondonMapOpening();
// Only a reproducible build supplies an epoch. Leave the runtime zone
// reader and all observation dates intact.
const data = opening.zonePintIndex && process.env.SOURCE_DATE_EPOCH !== undefined
  ? { ...opening, zonePintIndex: { ...opening.zonePintIndex, computedAt: buildClock().toISOString() } }
  : opening;
const { earlyVenues, ground } = data.openingLayers;
if (ground && process.env.PUBMAX_EARLY_MAP_ENABLED?.trim() !== "0" && !earlyVenues.length) {
  throw new Error("No verified opening pins for the London map.");
}
await writeFile("data/generated/london_map_opening.json", JSON.stringify(data));
console.log("Prepared %d opening pubs for the London map.", earlyVenues.length);

// Every other city's first frame reads one file: its core. A city whose file
// is missing, stale or holds no recorded price gets no entry and opens as before.
const cities = {};
for (const { id, slimVenuesPath } of listEnabledCities()) {
  if (id === "london") continue;
  const payload = JSON.parse(await readFile(`public${guessedCoreShardUrl(slimVenuesPath)}`, "utf8").catch(() => "null"));
  const rows = payload?.revision === opening.revision ? rowsFromSlimPayload(payload) : null;
  const layers = rows ? cityMapOpeningLayers(id, rows) : null;
  if (layers?.earlyVenues.length) cities[id] = layers;
}
await writeFile("data/generated/city_map_openings.json", JSON.stringify({ revision: opening.revision, cities }));
console.log("Prepared opening pubs for %d city maps.", Object.keys(cities).length);

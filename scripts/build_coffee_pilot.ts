import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import {
  COFFEE_PILOT_PATH,
  coffeePilotCafes,
  coffeePilotShards,
  type CoffeePilotRow,
} from "@/lib/coffeePilot";
import { parseLondonVenueManifest, parseLondonVenueShardForEntry } from "@/lib/londonVenueShards";
import { COFFEE_PILOT_FILE, coffeePilotProblems, shoreditchCafeNames } from "./lib/coffeePilotRows.mjs";

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function buildCoffeePilotPack() {
  const pilot = readJson(COFFEE_PILOT_FILE);
  const names = shoreditchCafeNames(process.cwd());
  const problems = coffeePilotProblems(pilot, new Set(names.keys()), Date.now(), names);
  if (problems.length) throw new Error(problems.join("\n"));

  const manifest = parseLondonVenueManifest(readJson("public/data/london_venues/manifest.json"));
  if (!manifest) throw new Error("London venue manifest is malformed");
  const venues = coffeePilotShards(manifest.shards).flatMap((entry) => {
    const shard = parseLondonVenueShardForEntry(readJson(`public${entry.url}`), entry);
    if (!shard) throw new Error(`London venue shard ${entry.id} is malformed`);
    return shard;
  });
  return coffeePilotCafes((pilot as { rows: CoffeePilotRow[] }).rows, venues);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cafes = buildCoffeePilotPack();
  writeFileSync(`public${COFFEE_PILOT_PATH}`, JSON.stringify(cafes));
  console.log("Prepared %d Shoreditch cafes.", cafes.length);
}

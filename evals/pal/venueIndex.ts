import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { slimVenueNameFields } from "@/lib/venueDisplay";
import { venueSearchNames } from "@/lib/venueSearchNames.mjs";

type SlimRow = {
  id?: string;
  name?: string;
  sourceName?: string;
  cheapestPrice?: number;
};

type UkShard = { pubs: [ref: string][]; listedPints?: Record<string, [pence: number, day: number]> };

export type PalEvalVenueIndex = {
  ids: Set<string>;
  priceById: Map<string, number>;
  namesById: Map<string, string[]>;
};

export function loadPalEvalVenueIndex(cwd = process.cwd()): PalEvalVenueIndex {
  const path = join(cwd, "public/data/venues_slim.json");
  const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
  const rows = (rowsFromSlimPayload(raw) ?? []) as SlimRow[];
  const ids = new Set<string>();
  const priceById = new Map<string, number>();
  const namesById = new Map<string, string[]>();
  for (const row of rows) {
    const id = typeof row.id === "string" ? row.id : "";
    if (id) ids.add(id);
    if (id && typeof row.name === "string" && row.name.trim()) {
      namesById.set(id, venueSearchNames({ id, ...slimVenueNameFields({ name: row.name, sourceName: row.sourceName }) }));
    }
    if (id && typeof row.cheapestPrice === "number" && Number.isFinite(row.cheapestPrice)) {
      priceById.set(id, row.cheapestPrice);
    }
  }
  // Pal's price answers reach every UK pub on the map, so grade those against the map's own pint.
  const packs = join(cwd, "public/data/uk_base/packs");
  for (const file of readdirSync(packs, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".json")) continue;
    const shard = JSON.parse(readFileSync(join(packs, file), "utf8")) as UkShard;
    for (const [ref] of shard.pubs) ids.add(`venue-uk-${ref}`);
    for (const [ref, [pence]] of Object.entries(shard.listedPints ?? {})) priceById.set(`venue-uk-${ref}`, pence / 100);
  }
  return { ids, priceById, namesById };
}

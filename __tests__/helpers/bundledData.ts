import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { VenuePrice } from "@/lib/venues";

// Bundled data packs are read at run time. A static JSON import makes tsc type
// every row as a literal, and these packs cost the full typecheck hundreds of
// megabytes of heap.
export function readBundledJson<T = unknown>(path: string): T {
  return JSON.parse(readFileSync(join(process.cwd(), path), "utf8")) as T;
}

export const PINT_DATASET = readBundledJson<VenuePrice[]>("public/data/pint_prices_app_dataset.json");

// Where a city's What's-On events file lives, and nothing else.
//
// The keyless Common reader (commonRefresh.mjs) joins its rows into this file.

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function eventsOutputPath(city = "london") {
  return join(ROOT, "public", "data", "whats_on", `events_${city}.json`);
}

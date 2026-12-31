import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildClock } from "./buildClock.mjs";

// Reading the bundle later must not change the order of its dated prices.
export function ukPriceAuditTime(root) {
  const manifest = join(root, "public/data/uk_prices/manifest.json");
  // A standalone historical ledger can predate the bundle manifest.
  if (!existsSync(manifest)) return buildClock().getTime();
  const { generatedAt } = JSON.parse(readFileSync(manifest, "utf8"));
  const time = typeof generatedAt === "string" ? Date.parse(generatedAt) : NaN;
  if (!Number.isFinite(time)) throw new Error("The UK price manifest needs a valid generatedAt time");
  return time;
}

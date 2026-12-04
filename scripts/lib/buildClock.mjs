import { readFileSync } from "node:fs";
import path from "node:path";

export function buildClock() {
  let recorded;
  if (process.env.SOURCE_DATE_EPOCH === undefined) {
    try {
      recorded = JSON.parse(readFileSync(path.join(process.cwd(), "public/data/uk_prices/manifest.json"), "utf8")).sourceDateEpoch;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  const epoch = process.env.SOURCE_DATE_EPOCH ?? (recorded === undefined ? undefined : String(recorded));
  if (epoch === undefined) return new Date(Math.floor(Date.now() / 1000) * 1000);
  if (!/^\d+$/.test(epoch)) throw new Error("SOURCE_DATE_EPOCH must be a non-negative integer");
  const date = new Date(Number(epoch) * 1000);
  if (!Number.isFinite(date.getTime())) throw new Error("SOURCE_DATE_EPOCH is outside the supported date range");
  return date;
}

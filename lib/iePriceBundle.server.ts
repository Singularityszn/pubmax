import "server-only";

import { promises as fs } from "fs";
import path from "path";

import { iePriceRow } from "@/lib/iePriceRow";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

const BUNDLE_PATH = path.join(/* turbopackIgnore: true */ process.cwd(), "public/data/ie_prices/rows.json");

export type IePriceBundleReadStatus = "ready" | "empty" | "unavailable";

type IePriceBundleRead = {
  status: IePriceBundleReadStatus;
  rowsFor: (venueId: string) => UkPriceBundleRow[];
};

const UNAVAILABLE: IePriceBundleRead = { status: "unavailable", rowsFor: () => [] };

let cached: IePriceBundleRead | null = null;
let pending: Promise<IePriceBundleRead> | null = null;

async function load(): Promise<IePriceBundleRead> {
  try {
    const raw = JSON.parse(await fs.readFile(/* turbopackIgnore: true */ BUNDLE_PATH, "utf8")) as { rows?: unknown };
    const byVenue = new Map<string, UkPriceBundleRow[]>();
    for (const entry of Array.isArray(raw?.rows) ? raw.rows : []) {
      const row = iePriceRow(entry);
      if (!row) continue;
      const held = byVenue.get(row.venueId) ?? [];
      held.push(row);
      byVenue.set(row.venueId, held);
    }
    const read: IePriceBundleRead = {
      status: byVenue.size > 0 ? "ready" : "empty",
      rowsFor: (venueId) => byVenue.get(venueId) ?? [],
    };
    cached = read;
    return read;
  } catch {
    return UNAVAILABLE;
  } finally {
    pending = null;
  }
}

export async function iePriceBundleReader(): Promise<IePriceBundleRead> {
  if (cached) return cached;
  pending ??= load();
  return pending;
}

export async function iePriceBundleRowsFor(venueId: string): Promise<{ status: IePriceBundleReadStatus; rows: UkPriceBundleRow[] }> {
  const read = await iePriceBundleReader();
  return { status: read.status, rows: read.rowsFor(venueId) };
}

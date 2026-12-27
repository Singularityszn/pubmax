// A pub's stock list - dual backend (process memory + Supabase, migration
// 0333). Browser roles hold no grant, so every read and write comes through a
// route that has checked the caller runs the pub.
//
// Every method THROWS on a hard failure, so a fault never reads as a pub with
// no stock list. `stockNotReady` says when the throw means the table is not there yet.

import "server-only";

import { randomUUID } from "crypto";

import { stockLineKey, STOCK_LINES_MAX, type StockLine, type StockLineInput } from "@/lib/pubStock";
import { admin, createDualBackendStore, missingTables, whereVenueIdIn } from "@/lib/storeBackend";
import { storedVenueIds } from "@/lib/venueAliases";

type StockChange = "saved" | "missing" | "duplicate";

export type PubStockStore = {
  /** Lines come in supplier order, then by name. */
  read(venueId: string): Promise<StockLine[]>;
  /** Adds the lines the pub does not hold yet and answers how many it added. */
  add(venueId: string, lines: readonly StockLineInput[]): Promise<number>;
  edit(venueId: string, id: string, line: StockLineInput): Promise<StockChange>;
  /** False when this pub holds no such line. */
  count(venueId: string, id: string, countTenths: number): Promise<boolean>;
  remove(venueId: string, id: string): Promise<boolean>;
};

/** True when a store error means migration 0333 is not applied yet. */
export const stockNotReady = missingTables("pub_stock_lines");

const inOrder = (a: StockLine, b: StockLine) => a.supplier.localeCompare(b.supplier) || a.name.localeCompare(b.name);

// ── Memory ───────────────────────────────────────────────────────────────────
let held: (StockLine & { venueId: string })[] = [];

async function heldLine(venueId: string, id: string) {
  const ids = await storedVenueIds(venueId);
  return held.find((row) => row.id === id && ids.includes(row.venueId));
}

const memoryStore: PubStockStore = {
  async read(venueId) {
    const ids = await storedVenueIds(venueId);
    return held.filter((row) => ids.includes(row.venueId))
      .map(({ id, name, supplier, pack, parTenths, tied, countTenths, countedAt }) => ({ id, name, supplier, pack, parTenths, tied, countTenths, countedAt }))
      .sort(inOrder);
  },
  async add(venueId, lines) {
    let added = 0;
    for (const line of lines) {
      if (held.some((row) => row.venueId === venueId && stockLineKey(row.name, row.pack) === stockLineKey(line.name, line.pack))) continue;
      held.push({ ...line, id: randomUUID(), venueId, countTenths: null, countedAt: null });
      added += 1;
    }
    return added;
  },
  async edit(venueId, id, line) {
    const row = await heldLine(venueId, id);
    if (!row) return "missing";
    const key = stockLineKey(line.name, line.pack);
    if (held.some((other) => other !== row && other.venueId === row.venueId && stockLineKey(other.name, other.pack) === key)) return "duplicate";
    // A count of the old product or pack says nothing about the new one.
    Object.assign(row, line, stockLineKey(row.name, row.pack) === key ? {} : { countTenths: null, countedAt: null });
    return "saved";
  },
  async count(venueId, id, countTenths) {
    const row = await heldLine(venueId, id);
    if (row) Object.assign(row, { countTenths, countedAt: new Date().toISOString() });
    return Boolean(row);
  },
  async remove(venueId, id) {
    const row = await heldLine(venueId, id);
    held = held.filter((other) => other !== row);
    return Boolean(row);
  },
};

// ── Supabase ─────────────────────────────────────────────────────────────────
const UNIQUE_VIOLATION = "23505";
type Failure = { message: string; code?: string } | null;

function rows<T>({ data, error }: { data: T[] | null; error: Failure }): T[] {
  if (error) throw new Error(error.message);
  return data ?? [];
}

const durableStore: PubStockStore = {
  async read(venueId) {
    const found = rows(await whereVenueIdIn(
      admin().from("pub_stock_lines").select("id,name,supplier,pack,par_tenths,tied,count_tenths,counted_at"),
      await storedVenueIds(venueId),
    ).limit(STOCK_LINES_MAX * 2));
    return found.map((row) => ({
      id: row.id, name: row.name, supplier: row.supplier, pack: row.pack, parTenths: row.par_tenths,
      tied: row.tied, countTenths: row.count_tenths, countedAt: row.counted_at,
    })).sort(inOrder);
  },
  async add(venueId, lines) {
    return rows(await admin().from("pub_stock_lines").upsert(lines.map((line) => ({
      venue_id: venueId, name: line.name, supplier: line.supplier, pack: line.pack,
      line_key: stockLineKey(line.name, line.pack), par_tenths: line.parTenths, tied: line.tied,
    })), { onConflict: "venue_id,line_key", ignoreDuplicates: true }).select("id")).length;
  },
  async edit(venueId, id, line) {
    const ids = await storedVenueIds(venueId);
    const key = stockLineKey(line.name, line.pack);
    const changed = { name: line.name, supplier: line.supplier, pack: line.pack, line_key: key, par_tenths: line.parTenths, tied: line.tied };
    // A count of the old product or pack says nothing about the new one, so the first statement clears it. Each statement is whole on its own.
    const renamed = await whereVenueIdIn(admin().from("pub_stock_lines").update({ ...changed, count_tenths: null, counted_at: null })
      .eq("id", id).neq("line_key", key), ids).select("id");
    if (renamed.error?.code === UNIQUE_VIOLATION) return "duplicate";
    if (rows(renamed).length > 0) return "saved";
    return rows(await whereVenueIdIn(admin().from("pub_stock_lines").update(changed).eq("id", id), ids).select("id")).length > 0 ? "saved" : "missing";
  },
  async count(venueId, id, countTenths) {
    return rows(await whereVenueIdIn(
      admin().from("pub_stock_lines").update({ count_tenths: countTenths, counted_at: new Date().toISOString() }).eq("id", id),
      await storedVenueIds(venueId),
    ).select("id")).length > 0;
  },
  async remove(venueId, id) {
    return rows(await whereVenueIdIn(admin().from("pub_stock_lines").delete().eq("id", id), await storedVenueIds(venueId)).select("id")).length > 0;
  },
};

export const pubStockStore = createDualBackendStore(memoryStore, durableStore);

export function __resetPubStock(): void {
  held = [];
}

// A pub's stock list - dual backend (process memory + Supabase, migration
// 0333). Browser roles hold no grant, so every read and write comes through a
// route that has checked the caller runs the pub.
//
// A read answers only lines written by the pub's verified operators right now
// (lib/pubRows.server.ts), so a later operator never reads an earlier one's list.
//
// Every method THROWS on a hard failure, so a fault never reads as a pub with
// no stock list. `stockNotReady` says when the throw means the table is not there yet.

import "server-only";

import { randomUUID } from "crypto";

import { stockLineKey, STOCK_LINES_MAX, type StockLine, type StockLineInput } from "@/lib/pubStock";
import { everyRow, pubRows, visible } from "@/lib/pubRows.server";
import { admin, createDualBackendStore, isMissingDatabaseFunction, missingTables } from "@/lib/storeBackend";

type StockChange = "saved" | "missing" | "duplicate";

export type PubStockStore = {
  /** Lines come in supplier order, then by name. */
  read(venueId: string): Promise<StockLine[]>;
  /** Adds the lines the pub does not hold yet, up to STOCK_LINES_MAX in all, and answers how many it added. */
  add(venueId: string, accountId: string, lines: readonly StockLineInput[]): Promise<number>;
  edit(venueId: string, id: string, line: StockLineInput): Promise<StockChange>;
  /** False when this pub holds no such line. With `onlyIfNever`, also false when the line has a count, which then stays. */
  count(venueId: string, id: string, countTenths: number, onlyIfNever?: boolean): Promise<boolean>;
  remove(venueId: string, id: string): Promise<boolean>;
};

const missingTable = missingTables("pub_stock_lines");
/** True when a store error means migration 0333 is not applied yet. */
export const stockNotReady = (error: unknown): boolean => missingTable(error) || isMissingDatabaseFunction(error);

const inOrder = (a: StockLine, b: StockLine) => a.supplier.localeCompare(b.supplier) || a.name.localeCompare(b.name);

// ── Memory ───────────────────────────────────────────────────────────────────
type Held = StockLine & { venueId: string; writtenBy: string };
let held: Held[] = [];

const seenBy = ({ ids, writers }: Awaited<ReturnType<typeof pubRows>>): Held[] =>
  held.filter((row) => ids.includes(row.venueId) && writers.includes(row.writtenBy));
const seenLines = async (venueId: string): Promise<Held[]> => seenBy(await pubRows(venueId));
async function heldLine(venueId: string, id: string) {
  return (await seenLines(venueId)).find((row) => row.id === id);
}

const memoryStore: PubStockStore = {
  async read(venueId) {
    return (await seenLines(venueId))
      .map(({ id, name, supplier, pack, parTenths, tied, countTenths, countedAt }) => ({ id, name, supplier, pack, parTenths, tied, countTenths, countedAt }))
      .sort(inOrder);
  },
  async add(venueId, accountId, lines) {
    // Read and written in one step, as the database function is: two adds at once never both add a product.
    const seen = seenBy(await pubRows(venueId));
    let added = 0;
    for (const line of lines) {
      if (seen.length >= STOCK_LINES_MAX) break;
      if (seen.some((row) => stockLineKey(row.name, row.pack) === stockLineKey(line.name, line.pack))) continue;
      const row = { ...line, id: randomUUID(), venueId, writtenBy: accountId, countTenths: null, countedAt: null };
      held.push(row);
      seen.push(row);
      added += 1;
    }
    return added;
  },
  async edit(venueId, id, line) {
    const seen = await seenLines(venueId);
    const row = seen.find((other) => other.id === id);
    if (!row) return "missing";
    const key = stockLineKey(line.name, line.pack);
    if (seen.some((other) => other !== row && stockLineKey(other.name, other.pack) === key)) return "duplicate";
    // A count of the old product or pack says nothing about the new one.
    Object.assign(row, line, stockLineKey(row.name, row.pack) === key ? {} : { countTenths: null, countedAt: null });
    return "saved";
  },
  async count(venueId, id, countTenths, onlyIfNever = false) {
    const row = await heldLine(venueId, id);
    if (!row || (onlyIfNever && row.countTenths !== null)) return false;
    Object.assign(row, { countTenths, countedAt: new Date().toISOString() });
    return true;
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
    const pub = await pubRows(venueId);
    const found = await everyRow((from, to) => visible(
      admin().from("pub_stock_lines").select("id,name,supplier,pack,par_tenths,tied,count_tenths,counted_at"), pub,
    ).order("id").range(from, to));
    return found.map((row) => ({
      id: row.id, name: row.name, supplier: row.supplier, pack: row.pack, parTenths: row.par_tenths,
      tied: row.tied, countTenths: row.count_tenths, countedAt: row.counted_at,
    })).sort(inOrder);
  },
  // The database adds the lines under one lock for the pub, so two requests at once cannot pass the limit or add one product twice.
  async add(venueId, accountId, lines) {
    const { ids, writers } = await pubRows(venueId);
    const { data, error } = await admin().rpc("add_pub_stock_lines", {
      p_venue_id: venueId, p_venue_ids: ids, p_writers: writers, p_written_by: accountId, p_max: STOCK_LINES_MAX,
      p_lines: lines.map((line) => ({
        name: line.name, supplier: line.supplier, pack: line.pack,
        line_key: stockLineKey(line.name, line.pack), par_tenths: line.parTenths, tied: line.tied,
      })),
    });
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return Array.isArray(data) ? data.length : 0;
  },
  async edit(venueId, id, line) {
    const pub = await pubRows(venueId);
    const key = stockLineKey(line.name, line.pack);
    const changed = { name: line.name, supplier: line.supplier, pack: line.pack, line_key: key, par_tenths: line.parTenths, tied: line.tied };
    // Another member of staff may hold the product under their own account, where the unique key does not reach.
    if (rows(await visible(admin().from("pub_stock_lines").select("id").eq("line_key", key).neq("id", id), pub).limit(1)).length > 0) return "duplicate";
    // A count of the old product or pack says nothing about the new one, so the first statement clears it. Each statement is whole on its own.
    const renamed = await visible(admin().from("pub_stock_lines").update({ ...changed, count_tenths: null, counted_at: null })
      .eq("id", id).neq("line_key", key), pub).select("id");
    if (renamed.error?.code === UNIQUE_VIOLATION) return "duplicate";
    if (rows(renamed).length > 0) return "saved";
    return rows(await visible(admin().from("pub_stock_lines").update(changed).eq("id", id), pub).select("id")).length > 0 ? "saved" : "missing";
  },
  async count(venueId, id, countTenths, onlyIfNever = false) {
    const write = admin().from("pub_stock_lines").update({ count_tenths: countTenths, counted_at: new Date().toISOString() }).eq("id", id);
    // The database checks the count in the same statement, so a count made a moment ago is never replaced.
    return rows(await visible(onlyIfNever ? write.is("count_tenths", null) : write, await pubRows(venueId)).select("id")).length > 0;
  },
  async remove(venueId, id) {
    return rows(await visible(admin().from("pub_stock_lines").delete().eq("id", id), await pubRows(venueId)).select("id")).length > 0;
  },
};

export const pubStockStore = createDualBackendStore(memoryStore, durableStore);

export function __resetPubStock(): void {
  held = [];
}

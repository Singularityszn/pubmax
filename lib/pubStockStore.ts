// A pub's stock list and the record of every change to it - dual backend
// (process memory + Supabase, migrations 0333 and 0340). Browser roles hold no
// grant, so every read and write comes through a route that has checked the
// caller runs the pub.
//
// A read answers only lines written by the pub's verified operators right now
// (lib/pubRows.server.ts), so a later operator never reads an earlier one's list.
//
// Every method THROWS on a hard failure, so a fault never reads as a pub with
// no stock list. `stockNotReady` says when the throw means a table or function
// is not there yet. With only 0333 applied the list and its counts still work:
// a line then holds what it last counted, and a move is refused.

import "server-only";

import { randomUUID } from "crypto";

import {
  movedSinceCount, onHandTenths, stockLineKey, STOCK_LINES_MAX,
  type StockLine, type StockLineInput, type StockMove, type StockMoveKind, type StockMoveRecord,
} from "@/lib/pubStock";
import { everyRow, pubRows, visible } from "@/lib/pubRows.server";
import { admin, createDualBackendStore, isMissingDatabaseFunction, missingTables } from "@/lib/storeBackend";

type StockChange = "saved" | "missing" | "duplicate";

export type PubStockStore = {
  /** Lines come in supplier order, then by name. */
  read(venueId: string): Promise<StockLine[]>;
  /** Adds the lines the pub does not hold yet, up to STOCK_LINES_MAX in all, and answers how many it added. */
  add(venueId: string, accountId: string, lines: readonly StockLineInput[]): Promise<number>;
  edit(venueId: string, id: string, line: StockLineInput): Promise<StockChange>;
  /** Saves the count and adds its `count` move together. False when this pub holds no such line. */
  count(venueId: string, accountId: string, id: string, countTenths: number): Promise<boolean>;
  remove(venueId: string, id: string): Promise<boolean>;
  /** Adds one move for each listed line this pub holds, and answers how many it added. Moves are never changed or removed. */
  move(venueId: string, accountId: string, moves: readonly StockMove[]): Promise<number>;
  /** A line's moves, newest first. */
  moves(venueId: string, lineKey: string, limit: number): Promise<StockMoveRecord[]>;
};

const missingTable = missingTables("pub_stock_lines", "pub_stock_moves");
/** True when a store error means migration 0333 or 0340 is not applied yet. */
export const stockNotReady = (error: unknown): boolean => missingTable(error) || isMissingDatabaseFunction(error);

const inOrder = (a: StockLine, b: StockLine) => a.supplier.localeCompare(b.supplier) || a.name.localeCompare(b.name);

// ── Memory ───────────────────────────────────────────────────────────────────
type Held = Omit<StockLine, "onHandTenths"> & { venueId: string; writtenBy: string };
/** Oldest first. */
type HeldMove = StockMoveRecord & { venueId: string; writtenBy: string; lineKey: string };
let held: Held[] = [];
let heldMoves: HeldMove[] = [];

async function seenLines(venueId: string): Promise<Held[]> {
  const { ids, writers } = await pubRows(venueId);
  return held.filter((row) => ids.includes(row.venueId) && writers.includes(row.writtenBy));
}
async function heldLine(venueId: string, id: string) {
  return (await seenLines(venueId)).find((row) => row.id === id);
}
async function seenMoves(venueId: string): Promise<HeldMove[]> {
  const { ids, writers } = await pubRows(venueId);
  return heldMoves.filter((row) => ids.includes(row.venueId) && writers.includes(row.writtenBy));
}
function hold(venueId: string, writtenBy: string, move: StockMove | { lineKey: string; kind: "count"; tenths: number }): void {
  heldMoves.push({
    id: randomUUID(), venueId, writtenBy, lineKey: move.lineKey, kind: move.kind, tenths: move.tenths,
    orderId: ("orderId" in move ? move.orderId : null) ?? null, note: ("note" in move ? move.note : null) ?? null, at: new Date().toISOString(),
  });
}

const memoryStore: PubStockStore = {
  async read(venueId) {
    const moves = await seenMoves(venueId);
    return (await seenLines(venueId))
      .map(({ id, name, supplier, pack, parTenths, tied, countTenths, countedAt }) => ({
        id, name, supplier, pack, parTenths, tied, countTenths, countedAt,
        onHandTenths: onHandTenths(countTenths, movedSinceCount(moves.filter((move) => move.lineKey === stockLineKey(name, pack)))),
      }))
      .sort(inOrder);
  },
  async add(venueId, accountId, lines) {
    const seen = await seenLines(venueId);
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
  async count(venueId, accountId, id, countTenths) {
    const row = await heldLine(venueId, id);
    if (!row) return false;
    Object.assign(row, { countTenths, countedAt: new Date().toISOString() });
    hold(venueId, accountId, { lineKey: stockLineKey(row.name, row.pack), kind: "count", tenths: countTenths });
    return true;
  },
  async remove(venueId, id) {
    const row = await heldLine(venueId, id);
    held = held.filter((other) => other !== row);
    return Boolean(row);
  },
  async move(venueId, accountId, moves) {
    const { writers } = await pubRows(venueId);
    if (!writers.includes(accountId)) return 0;
    const keys = new Set((await seenLines(venueId)).map((row) => stockLineKey(row.name, row.pack)));
    const kept = moves.filter((move) => keys.has(move.lineKey));
    // One order delivers a line once, as the unique index says in the database.
    if (kept.some((move) => move.orderId && heldMoves.some((other) => other.orderId === move.orderId && other.lineKey === move.lineKey))) {
      throw new Error("That order already delivered this line.");
    }
    for (const move of kept) hold(venueId, accountId, move);
    return kept.length;
  },
  async moves(venueId, lineKey, limit) {
    return (await seenMoves(venueId)).filter((move) => move.lineKey === lineKey).reverse().slice(0, limit)
      .map(({ id, kind, tenths, orderId, note, at }) => ({ id, kind, tenths, orderId, note, at }));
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
    // One statement reads each count with the moves after it, so a count saved between two reads cannot split them.
    // Before 0340 nothing has moved, so a line holds what it last counted.
    const moved = await admin().rpc("pub_stock_moved", { p_venue_ids: pub.ids, p_writers: pub.writers });
    if (moved.error && !isMissingDatabaseFunction(moved.error)) throw new Error(moved.error.message);
    const held = new Map(((moved.data ?? []) as { line_id: string; count_tenths: number | null; counted_at: string | null; moved: number }[])
      .map((row) => [row.line_id, row]));
    return found.map((row) => {
      const now = held.get(row.id) ?? { count_tenths: row.count_tenths, counted_at: row.counted_at, moved: 0 };
      return {
        id: row.id, name: row.name, supplier: row.supplier, pack: row.pack, parTenths: row.par_tenths, tied: row.tied,
        countTenths: now.count_tenths, countedAt: now.counted_at, onHandTenths: onHandTenths(now.count_tenths, Number(now.moved)),
      };
    }).sort(inOrder);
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
  async count(venueId, accountId, id, countTenths) {
    const pub = await pubRows(venueId);
    const { data, error } = await admin().rpc("count_pub_stock_line", {
      p_venue_id: venueId, p_venue_ids: pub.ids, p_writers: pub.writers, p_written_by: accountId, p_line_id: id, p_tenths: countTenths,
    });
    if (!error) return data === true;
    if (!isMissingDatabaseFunction(error)) throw new Error(error.message);
    // Before 0340 there is no record of moves to add to, and the count still saves.
    return rows(await visible(
      admin().from("pub_stock_lines").update({ count_tenths: countTenths, counted_at: new Date().toISOString() }).eq("id", id), pub,
    ).select("id")).length > 0;
  },
  async remove(venueId, id) {
    return rows(await visible(admin().from("pub_stock_lines").delete().eq("id", id), await pubRows(venueId)).select("id")).length > 0;
  },
  async move(venueId, accountId, moves) {
    const { ids, writers } = await pubRows(venueId);
    const { data, error } = await admin().rpc("append_pub_stock_moves", {
      p_venue_id: venueId, p_venue_ids: ids, p_writers: writers, p_written_by: accountId,
      p_moves: moves.map((move) => ({ line_key: move.lineKey, kind: move.kind, tenths: move.tenths, order_id: move.orderId ?? null, note: move.note ?? null })),
    });
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return typeof data === "number" ? data : 0;
  },
  async moves(venueId, lineKey, limit) {
    return rows(await visible(
      admin().from("pub_stock_moves").select("id,kind,tenths,order_id,note,created_at").eq("line_key", lineKey), await pubRows(venueId),
    ).order("seq", { ascending: false }).limit(limit))
      .map((row) => ({ id: row.id, kind: row.kind as StockMoveKind, tenths: Number(row.tenths), orderId: row.order_id, note: row.note, at: row.created_at }));
  },
};

export const pubStockStore = createDualBackendStore(memoryStore, durableStore);

export function __resetPubStock(): void {
  held = [];
  heldMoves = [];
}

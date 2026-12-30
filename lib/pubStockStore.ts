// A pub's stock list and the record of every change to it - dual backend
// (process memory + Supabase, migrations 0333 and 0344). Browser roles hold no
// grant, so every read and write comes through a route that has checked the
// caller runs the pub.
//
// A read answers only lines kept by the pub's verified operators right now
// (lib/pubRows.server.ts). A MOVE BELONGS TO ITS LINE: the pub reads it while
// it reads the line, whoever wrote it, so what a line holds never changes when
// a person leaves the pub. The pub's current staff so read a leaver's entries
// on a line one of them keeps. No read answers who wrote a move. A new
// operator reads nothing only when no keeper of the line still runs the pub.
//
// Every method THROWS on a hard failure, so a fault never reads as a pub with
// no stock list. `stockNotReady` says when the throw means a table or function
// is not there yet. With only 0333 applied the list and its counts still work:
// a line then holds what it last counted, and a move is refused. With 0344
// applied a count is saved only by its function: when PostgREST cannot find
// it the count is "not ready", never a direct update.

import "server-only";

import { randomUUID } from "crypto";
import { recordHeldPour } from "@/lib/tabPourEvidence.server";
import { tradingDayAt } from "@/lib/dayBook";
import type { Database } from "@/types/database";

import {
  movedSinceCount, onHandTenths, stockLineKey, STOCK_LINES_MAX,
  type StockLine, type StockLineInput, type StockMove, type StockMoveKind, type StockMoveRecord,
} from "@/lib/pubStock";
import { memoryKeeper, shiftWrite, type PubWriter } from "@/lib/pubStaffStore";
import { everyRow, pubRows, visible } from "@/lib/pubRows.server";
import { admin, createDualBackendStore, isMissingDatabaseFunction, missingTables } from "@/lib/storeBackend";

type StockChange = "saved" | "missing" | "duplicate";
type StockCountOptions = {
  /** The newest move the caller read for the line. When the line has a later one that is not a sale, the count is "stale". Sales block a first count from a sheet, but never a manual count. */
  seen?: number;
  /** Save only a first count. A line that already has a count is "counted" and nothing changes. */
  ifNeverCounted?: boolean;
  /**
   * The key of this attempt (`cleanCountAttempt`). THE LINE BOOKS A COUNT ONCE FOR EACH KEY: a key the line already
   * holds writes nothing and answers the line's newest move, as a count that saved does, before any other rule. So
   * "stale" always means that nothing was saved. Without a key every call is a new count.
   */
  attempt?: string;
};
/** The line's newest move after the count, or why nothing was saved: no such line, a conflicting move after `seen`, or a count it already had. */
type StockCounted = { lastMove: number } | "missing" | "stale" | "counted";

export type PubStockStore = {
  /** Lines come in supplier order, then by name. */
  read(venueId: string): Promise<StockLine[]>;
  /** Adds the lines the pub does not hold yet, up to STOCK_LINES_MAX in all, and answers how many it added. */
  add(venueId: string, accountId: string, lines: readonly StockLineInput[]): Promise<number>;
  /** A line that becomes another product or pack is a different product: its count and its moves go. */
  edit(venueId: string, id: string, line: StockLineInput): Promise<StockChange>;
  /**
   * Saves the count and adds its `count` move together. `key` is the product and pack the caller counted: a line
   * that is another product or pack now is "missing", so a count never lands on a line that was renamed under it.
   */
  count(venueId: string, accountId: PubWriter, id: string, key: string, countTenths: number, options?: StockCountOptions): Promise<StockCounted>;
  /** Removes the line and its moves. */
  remove(venueId: string, id: string): Promise<boolean>;
  /**
   * Books one move for each listed line this pub holds, once for each key, and answers how many of them the pub
   * holds, booked now or on an earlier try. A move leaves with its line, or when the line becomes another product or pack.
   */
  move(venueId: string, accountId: string, moves: readonly StockMove[]): Promise<number>;
  /** A line's newest moves for the screen, or all its moves through the snapshot the pub read for export. */
  moves(lineId: string, limit: number | { through: number }): Promise<StockMoveRecord[]>;
  /**
   * Every move these lines took from `from` up to `to`, oldest first. The caller has checked that the pub reads the
   * lines. THROWS when there are more than DAY_MOVES_MAX, so a day's figure is never a sum over part of it.
   */
  movedBetween(lineIds: readonly string[], from: string, to: string): Promise<StockDayMove[]>;
};
/** A move as a day's totals need it. It names no person. */
type StockDayMove = { lineId: string; kind: StockMoveKind; tenths: number; orderId: string | null };
/** The most moves one day's read answers. A round books one move for each product it pours. */
const DAY_MOVES_MAX = 10_000;

const missingTable = missingTables("pub_stock_lines", "pub_stock_moves");
/** True when a store error means migration 0333 or 0344 is not applied yet. */
export const stockNotReady = (error: unknown): boolean => missingTable(error) || isMissingDatabaseFunction(error);

const inOrder = (a: StockLine, b: StockLine) => a.supplier.localeCompare(b.supplier) || a.name.localeCompare(b.name);

// ── Memory ───────────────────────────────────────────────────────────────────
type Held = Omit<StockLine, "onHandTenths" | "lastMove"> & { venueId: string; writtenBy: string };
/** Oldest first. */
type HeldMove = StockMoveRecord & { seq: number; lineId: string; key: string | null };
let held: Held[] = [];
let heldMoves: HeldMove[] = [];
let lastSeq = 0;

const missingWaste = new Set<string>();
function forgetMoves({ id, venueId }: Held) {
  for (const move of movesOf(id)) {
    if (move.kind === "waste") missingWaste.add(JSON.stringify([venueId, tradingDayAt(new Date(move.at)).day]));
  }
  heldMoves = heldMoves.filter((move) => move.lineId !== id);
}
export function heldWasteIds(pub: Awaited<ReturnType<typeof pubRows>>, from: string, to: string) {
  const ids = new Set(seenBy(pub).map(line => line.id));
  return heldMoves.filter(move => move.kind === "waste" && ids.has(move.lineId) && move.at >= from && move.at < to)
    .map(move => move.id);
}

export function heldWasteGap({ ids, writers }: Awaited<ReturnType<typeof pubRows>>, day: string) {
  return ids.some(venue => missingWaste.has(JSON.stringify([venue, day])))
    || held.some(line => ids.includes(line.venueId) && !writers.includes(line.writtenBy)
      && movesOf(line.id).some(move => move.kind === "waste" && tradingDayAt(new Date(move.at)).day === day));
}

const seenBy = ({ ids, writers }: Awaited<ReturnType<typeof pubRows>>): Held[] =>
  held.filter((row) => ids.includes(row.venueId) && writers.includes(row.writtenBy));
const seenLines = async (venueId: string): Promise<Held[]> => seenBy(await pubRows(venueId));
async function heldLine(venueId: string, id: string) {
  return (await seenLines(venueId)).find((row) => row.id === id);
}
const movesOf = (lineId: string) => heldMoves.filter((move) => move.lineId === lineId);
/** The line of a product the pub uses: the one counted last, and the oldest when none is counted. `lines` are oldest first. */
function lineInUse(lines: readonly Held[], lineKey: string): Held | undefined {
  // The place of a line's count in the record says which count came last. Two counts can share one clock reading.
  const counted = (row: Held) => (row.countTenths === null ? 0 : movesOf(row.id).findLast((move) => move.kind === "count")?.seq ?? 0);
  return lines.filter((row) => stockLineKey(row.name, row.pack) === lineKey).sort((a, b) => counted(b) - counted(a))[0];
}
function hold(lineId: string, move: Pick<StockMove, "kind" | "tenths" | "orderId" | "note" | "key"> | { kind: "count"; tenths: number; key: string | null }, at = new Date().toISOString()): number {
  lastSeq += 1;
  heldMoves.push({
    id: randomUUID(), seq: lastSeq, lineId, kind: move.kind, tenths: move.tenths, key: move.key,
    orderId: ("orderId" in move ? move.orderId : null) ?? null, note: ("note" in move ? move.note : null) ?? null, at,
  });
  return lastSeq;
}

/**
 * MEMORY ONLY: what migration 0347 reads in SQL. For each line the pub reads, the moves after its last count whose
 * key starts with `prefix`, oldest first. A line that became another product, or was deleted, holds none.
 */
export async function heldMovesSinceCount(venueId: string, prefix: string): Promise<{ lineId: string; lineKey: string; moves: { seq: number; tenths: number; key: string }[] }[]> {
  return (await seenLines(venueId)).map((row) => {
    const counted = row.countTenths === null ? 0 : movesOf(row.id).findLast((move) => move.kind === "count")?.seq ?? 0;
    return {
      lineId: row.id, lineKey: stockLineKey(row.name, row.pack),
      moves: movesOf(row.id).flatMap(({ seq, tenths, key }) => (seq > counted && key?.startsWith(prefix) ? [{ seq, tenths, key }] : [])),
    };
  });
}

/** Memory counterpart of save_pub_till_day. Check the entire batch before the first write. */
export function holdTillMoves(
  pub: Awaited<ReturnType<typeof pubRows>>, day: { day: string; from: string; to: string },
  moves: readonly { id: string; product: string; micro: number; counted: boolean }[],
): "exists" | "changed" | "saved" {
  const key = `till:${day.day}`;
  const lines = seenBy(pub);
  for (const move of moves) {
    const line = lines.find((row) => row.id === move.id && stockLineKey(row.name, row.pack) === move.product);
    if (!line?.countedAt || (line.countedAt >= day.from) !== move.counted) return "changed";
    if (movesOf(move.id).some((row) => row.key === key)) return "exists";
  }
  const at = new Date(Date.parse(day.to) - 1000).toISOString();
  for (const move of moves) if (!move.counted) hold(move.id, { kind: "sale", tenths: -move.micro / 1_000_000, key, note: `Till · ${day.day}` }, at);
  return "saved";
}

const memoryStore: PubStockStore = {
  async read(venueId) {
    return (await seenLines(venueId))
      .map(({ id, name, supplier, pack, parTenths, tied, countTenths, countedAt }) => ({
        id, name, supplier, pack, parTenths, tied, countTenths, countedAt,
        // A line with no count has no figure, so its moves are not summed. `pub_stock_moved` has the same rule.
        onHandTenths: onHandTenths(countTenths, countTenths === null ? 0 : movedSinceCount(movesOf(id))), lastMove: movesOf(id).at(-1)?.seq ?? 0,
      }))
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
    // A count or a delivery of the old product or pack says nothing about the new one.
    const same = stockLineKey(row.name, row.pack) === key;
    Object.assign(row, line, same ? {} : { countTenths: null, countedAt: null });
    if (!same) forgetMoves(row);
    return "saved";
  },
  async count(venueId, writer, id, key, countTenths, { seen, ifNeverCounted, attempt } = {}) {
    const pub = await pubRows(venueId);
    const accountId = await memoryKeeper(writer, venueId, true);
    const row = pub.writers.includes(accountId) ? seenBy(pub).find((item) => item.id === id) : undefined;
    if (!row || stockLineKey(row.name, row.pack) !== key) return "missing";
    // The same attempt sent again: the first try saved it.
    if (attempt !== undefined && movesOf(id).some((move) => move.key === attempt)) return { lastMove: movesOf(id).at(-1)!.seq };
    if (ifNeverCounted && row.countTenths !== null) return "counted";
    if (seen !== undefined && movesOf(id).some((move) => move.seq > seen && (ifNeverCounted || move.kind !== "sale"))) return "stale";
    Object.assign(row, { countTenths, countedAt: new Date().toISOString() });
    return { lastMove: hold(id, { kind: "count", tenths: countTenths, key: attempt ?? null }) };
  },
  async remove(venueId, id) {
    const row = await heldLine(venueId, id);
    held = held.filter((other) => other !== row);
    if (row) forgetMoves(row);
    return Boolean(row);
  },
  async move(venueId, accountId, moves) {
    const { writers } = await pubRows(venueId);
    if (!writers.includes(accountId)) return 0;
    const seen = await seenLines(venueId);
    const kept = moves.flatMap((move) => {
      const line = move.lineId ? seen.find((row) => row.id === move.lineId && stockLineKey(row.name, row.pack) === move.lineKey) : lineInUse(seen, move.lineKey);
      return line ? [{ move, lineId: line.id }] : [];
    });
    // An `order:` key is the delivery of that order and of no other move, as the CHECK says in the database. Nothing is booked when one move breaks it.
    if (kept.some(({ move }) => (move.orderId ? move.key !== `order:${move.orderId}` : move.key.startsWith("order:")))) throw new Error("An order key names its own order.");
    for (const { move, lineId } of kept) {
      // The same key on the same line is the same attempt sent again.
      if (movesOf(lineId).some((other) => other.key === move.key)) continue;
      hold(lineId, move);
      if (move.kind === "sale" && move.tenths < 0 && move.key.startsWith("tab:")) {
        recordHeldPour(move.key, move.lineKey, move.tenths);
      }
    }
    return kept.length;
  },
  async moves(lineId, limit) {
    const moves = movesOf(lineId).reverse();
    const selected = typeof limit === "number" ? moves.slice(0, limit) : moves.filter((move) => move.seq <= limit.through);
    return selected.map(({ id, kind, tenths, orderId, note, at }) => ({ id, kind, tenths, orderId, note, at }));
  },
  async movedBetween(lineIds, from, to) {
    const found = heldMoves.filter((move) => lineIds.includes(move.lineId) && move.at >= from && move.at < to);
    if (found.length > DAY_MOVES_MAX) throw new Error(`More than ${DAY_MOVES_MAX} rows`);
    return found.map(({ lineId, kind, tenths, orderId }) => ({ lineId, kind, tenths, orderId }));
  },
};

// ── Supabase ─────────────────────────────────────────────────────────────────
const UNIQUE_VIOLATION = "23505";
/** The table refused a count that came without its place in the record of moves (0344). */
const COUNT_NEEDS_ITS_MOVE = "55000";
type Failure = { message: string; code?: string } | null;

function rows<T>({ data, error }: { data: T[] | null; error: Failure }): T[] {
  if (error) throw new Error(error.message);
  return data ?? [];
}

const durableStore: PubStockStore = {
  async read(venueId) {
    const pub = await pubRows(venueId);
    // Read product, count and moves in one snapshot. A rename clears the record.
    const moved = await admin().rpc("pub_stock_moved", { p_venue_ids: pub.ids, p_writers: pub.writers });
    if (!moved.error) {
      type Balance = Database["public"]["Functions"]["pub_stock_moved"]["Returns"][number];
      return ((moved.data ?? []) as Balance[]).map((row) => ({
        id: row.line_id, name: row.name, supplier: row.supplier, pack: row.pack, parTenths: row.par_tenths, tied: row.tied,
        countTenths: row.count_tenths, countedAt: row.counted_at, onHandTenths: onHandTenths(row.count_tenths, Number(row.moved)),
        lastMove: Number(row.last_move),
      })).sort(inOrder);
    }
    if (!isMissingDatabaseFunction(moved.error)) throw new Error(moved.error.message);
    // Only a database before 0344 can serve the count alone. A stale RPC cache must not hide moves.
    const found = await everyRow((from, to) => visible(
      admin().from("pub_stock_lines").select("*"), pub,
    ).order("id").range(from, to));
    if (found.some((row) => Object.hasOwn(row, "counted_seq"))) throw moved.error;
    return found.map((row) => ({
      id: row.id, name: row.name, supplier: row.supplier, pack: row.pack, parTenths: row.par_tenths, tied: row.tied,
      countTenths: row.count_tenths, countedAt: row.counted_at, onHandTenths: row.count_tenths, lastMove: 0,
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
    const { ids, writers } = await pubRows(venueId);
    const { data, error } = await admin().rpc("edit_pub_stock_line", {
      p_id: id, p_venue_ids: ids, p_writers: writers,
      p_line: { name: line.name, supplier: line.supplier, pack: line.pack, line_key: stockLineKey(line.name, line.pack),
        par_tenths: line.parTenths, tied: line.tied },
    });
    if (error?.code === UNIQUE_VIOLATION) return "duplicate";
    if (error) throw new Error(error.message);
    if (data === "saved" || data === "duplicate" || data === "missing") return data;
    throw new Error("Unexpected stock edit result");
  },
  async count(venueId, accountId, id, key, countTenths, { seen, ifNeverCounted, attempt } = {}) {
    const pub = await pubRows(venueId);
    if (typeof accountId !== "string") {
      const seq = await shiftWrite(accountId, pub, "count", {
        p_line_id: id, p_line_key: key, p_tenths: countTenths, p_seen: seen ?? null, p_key: attempt ?? null,
      });
      return typeof seq !== "number" ? "missing" : seq === 0 ? "stale" : { lastMove: seq };
    }
    const { data, error } = await admin().rpc("count_pub_stock_line", {
      p_venue_id: venueId, p_venue_ids: pub.ids, p_writers: pub.writers, p_written_by: accountId, p_line_id: id, p_line_key: key, p_tenths: countTenths,
      ...(seen === undefined ? {} : { p_seen: seen }), ...(ifNeverCounted ? { p_only_uncounted: true } : {}),
      ...(attempt === undefined ? {} : { p_key: attempt }),
    });
    // The line's newest move comes back, which is the new count or, for an attempt sent again, whatever came since: nothing when the pub reads no such line of that product and pack, 0 when the line had a conflicting move after `seen`, -1 when it had a count.
    if (!error) return typeof data !== "number" ? "missing" : data === 0 ? "stale" : data < 0 ? "counted" : { lastMove: data };
    if (!isMissingDatabaseFunction(error)) throw new Error(error.message);
    // Before 0344 there is no record of moves to add to, and the count still saves. After 0344 the table refuses a
    // count that comes without its move, so a function PostgREST cannot find reads as "not ready" and saves nothing.
    // BEFORE 0344 NOTHING HOLDS AN ATTEMPT'S KEY, so this cannot book a count once for each key. A count sent again
    // is saved again. With no other writer that is the same figure twice, and the line holds the same: before 0344
    // nothing but a count moves a line. It cannot promise more: when another phone's count landed between the first
    // try and the next, the next try puts the first count back over it. Nothing is refused as stale here either.
    const line = visible(admin().from("pub_stock_lines").update({ count_tenths: countTenths, counted_at: new Date().toISOString() }).eq("id", id).eq("line_key", key), pub);
    const saved = await (ifNeverCounted ? line.is("count_tenths", null) : line).select("id");
    if (saved.error?.code === COUNT_NEEDS_ITS_MOVE) throw Object.assign(new Error(error.message), { code: error.code });
    if (rows(saved).length > 0) return { lastMove: 0 };
    return ifNeverCounted && rows(await visible(admin().from("pub_stock_lines").select("id").eq("id", id).eq("line_key", key), pub).limit(1)).length > 0 ? "counted" : "missing";
  },
  async remove(venueId, id) {
    return rows(await visible(admin().from("pub_stock_lines").delete().eq("id", id), await pubRows(venueId)).select("id")).length > 0;
  },
  async move(venueId, accountId, moves) {
    const { ids, writers } = await pubRows(venueId);
    const { data, error } = await admin().rpc("append_pub_stock_moves", {
      p_venue_id: venueId, p_venue_ids: ids, p_writers: writers, p_written_by: accountId,
      p_moves: moves.map((move) => ({
        line_id: move.lineId ?? null, line_key: move.lineKey, kind: move.kind, tenths: move.tenths,
        order_id: move.orderId ?? null, note: move.note ?? null, key: move.key,
      })),
    });
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return typeof data === "number" ? data : 0;
  },
  async moves(lineId, limit) {
    const newest = () => admin().from("pub_stock_moves").select("id,kind,tenths,order_id,note,created_at")
      .eq("line_id", lineId).order("seq", { ascending: false });
    const moves = typeof limit === "number" ? rows(await newest().limit(limit))
      : await everyRow((from, to) => newest().lte("seq", limit.through).range(from, to));
    return moves.map((row) => ({ id: row.id, kind: row.kind as StockMoveKind, tenths: Number(row.tenths), orderId: row.order_id, note: row.note, at: row.created_at }));
  },
  // A pub keeps at most STOCK_LINES_MAX lines, so their ids fit one filter. The index on a line and its time serves each line.
  async movedBetween(lineIds, from, to) {
    if (lineIds.length === 0) return [];
    const found = await everyRow((start, end) => admin().from("pub_stock_moves").select("line_id,kind,tenths,order_id")
      .in("line_id", lineIds).gte("created_at", from).lt("created_at", to).order("seq").range(start, end), DAY_MOVES_MAX);
    return found.map((row) => ({ lineId: row.line_id, kind: row.kind as StockMoveKind, tenths: Number(row.tenths), orderId: row.order_id }));
  },
};

export const pubStockStore = createDualBackendStore(memoryStore, durableStore);

export function __resetPubStock(): void {
  held = [];
  heldMoves = [];
  missingWaste.clear();
  lastSeq = 0;
}

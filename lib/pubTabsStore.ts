// A pub's tabs - dual backend (process memory + Supabase, migration 0341).
// Browser roles hold no grant, so every read and write comes through a route
// that has checked the caller runs the pub.
//
// A read answers only tabs opened by the pub's verified operators right now
// (lib/pubRows.server.ts), so two staff share the tabs and a later operator
// never reads an earlier one's.
//
// The server role cannot write the table. `open_pub_tab` holds the limit of
// open tabs, and `change_pub_tab` is the one way a tab changes: it checks the
// tab is open at the revision the caller read.
//
// Every open and every change carries the key of its attempt. A key the pub
// already took answers what was saved and writes nothing, so a retry after a
// lost reply never opens a second tab or adds a round twice.
//
// A closed tab's sale goes on the stock record (lib/businessTabs.server.ts).
// `stockDue` says the sale is not there yet, and `booked` is the one way to say
// that it is. Before migration 0344 no tab is due, so nothing is booked until
// the database can remember that it was.
//
// Every method THROWS on a hard failure, so a fault never reads as a pub with
// no tabs. `tabsNotReady` says when the throw means the table is not there yet.

import "server-only";

import { randomUUID } from "crypto";

import { everyRow, pubRows, visible } from "@/lib/pubRows.server";
import { TABS_OPEN_MAX, type Tab, type TabLine } from "@/lib/pubTabs";
import { admin, createDualBackendStore, isMissingDatabaseFunction, missingTables } from "@/lib/storeBackend";
import type { Database, Json } from "@/types/database";

type TabState = Pick<Tab, "status" | "lines">;
/** A tab as the server holds it. `stockDue` is true for a closed tab whose sale is not on the stock record yet. */
export type StoredTab = Tab & { stockDue: boolean };
type TabChanged = { outcome: "saved" | "repeated" | "conflict"; tab: StoredTab } | { outcome: "missing" | "refused" };
/** A tab remembers the keys of this many of its latest changes. Migration 0341 keeps the same number. */
const KEYS_KEPT = 32;

export type PubTabsStore = {
  /** The open tabs and the tabs closed since `since`, in no order. A void tab is left out. */
  read(venueId: string, since: string): Promise<StoredTab[]>;
  /** The tab this attempt opened, the first time or again. Null when the pub has TABS_OPEN_MAX tabs open. */
  open(venueId: string, accountId: string, label: string, key: string): Promise<Tab | null>;
  /**
   * Writes `next(tab)` only while the tab is open at `revision`. `repeated` is an attempt the tab already
   * took: nothing is written again. `conflict` carries the tab as it stands when another change came first
   * or the tab is no longer open, and nothing is written. `refused` is a `next` that answers the tab it was
   * given. `missing` is a tab this pub does not hold.
   */
  change(venueId: string, id: string, revision: number, key: string, next: (tab: Tab) => TabState): Promise<TabChanged>;
  /** Says a closed tab's sale is on the stock record, or that it had nothing to book. A second call changes nothing. */
  booked(venueId: string, id: string): Promise<void>;
};

const missingTable = missingTables("pub_tabs");
/** True when a store error means migration 0341 is not applied yet. */
export const tabsNotReady = (error: unknown): boolean => missingTable(error) || isMissingDatabaseFunction(error);

// ── Memory ───────────────────────────────────────────────────────────────────
type Held = Tab & { venueId: string; writtenBy: string; openKey: string; changeKeys: string[]; stockBooked: boolean };
let held: Held[] = [];

async function seenTabs(venueId: string): Promise<Held[]> {
  const { ids, writers } = await pubRows(venueId);
  return held.filter((row) => ids.includes(row.venueId) && writers.includes(row.writtenBy));
}
const shown = ({ id, label, status, lines, revision, openedAt, closedAt }: Held): Tab =>
  ({ id, label, status, lines: lines.map((line) => ({ ...line })), revision, openedAt, closedAt });
const stored = (row: Held): StoredTab => ({ ...shown(row), stockDue: row.status === "closed" && !row.stockBooked });

const memoryStore: PubTabsStore = {
  async read(venueId, since) {
    return (await seenTabs(venueId))
      .filter((row) => row.status === "open" || (row.status === "closed" && row.closedAt! >= since))
      .map(stored);
  },
  async open(venueId, accountId, label, key) {
    const seen = await seenTabs(venueId);
    const opened = seen.find((row) => row.openKey === key);
    if (opened) return shown(opened);
    if (seen.filter((row) => row.status === "open").length >= TABS_OPEN_MAX) return null;
    const row: Held = {
      id: randomUUID(), venueId, writtenBy: accountId, openKey: key, changeKeys: [], stockBooked: false,
      label, status: "open", lines: [], revision: 0, openedAt: new Date().toISOString(), closedAt: null,
    };
    held.push(row);
    return shown(row);
  },
  async change(venueId, id, revision, key, next) {
    const row = (await seenTabs(venueId)).find((other) => other.id === id);
    if (!row) return { outcome: "missing" };
    const seen = stored(row);
    if (row.changeKeys.includes(key)) return { outcome: "repeated", tab: seen };
    if (row.status !== "open" || row.revision !== revision) return { outcome: "conflict", tab: seen };
    const wanted = next(seen);
    if (wanted === seen) return { outcome: "refused" };
    Object.assign(row, {
      status: wanted.status,
      lines: wanted.lines.map((line) => ({ ...line })),
      revision: revision + 1,
      changeKeys: [...row.changeKeys, key].slice(-KEYS_KEPT),
      closedAt: wanted.status === "open" ? null : new Date().toISOString(),
    });
    return { outcome: "saved", tab: stored(row) };
  },
  async booked(venueId, id) {
    const row = (await seenTabs(venueId)).find((other) => other.id === id);
    if (row?.status === "closed") row.stockBooked = true;
  },
};

// ── Supabase ─────────────────────────────────────────────────────────────────
type Row = Pick<Database["public"]["Tables"]["pub_tabs"]["Row"], "id" | "label" | "status" | "lines" | "revision" | "opened_at" | "closed_at">
  /** Absent before migration 0344. */
  & { stock_booked_at?: string | null };
const COLUMNS = "id,label,status,lines,revision,opened_at,closed_at";
const WITH_STOCK = `${COLUMNS},stock_booked_at` as const;
type Failure = { message: string; code?: string };

/** A deploy can run ahead of migration 0344. A read then asks again without its column, and no tab is due. */
async function beforeStockColumn<T extends { error: Failure | null }>(read: (columns: typeof WITH_STOCK | typeof COLUMNS) => PromiseLike<T>): Promise<T> {
  const answer = await read(WITH_STOCK);
  return answer.error?.message.includes("stock_booked_at") ? read(COLUMNS) : answer;
}

const instant = (value: string) => new Date(value).toISOString();
const tab = (row: Row): Tab => ({
  id: row.id,
  label: row.label,
  status: row.status as Tab["status"],
  lines: row.lines as TabLine[],
  revision: row.revision,
  openedAt: instant(row.opened_at),
  closedAt: row.closed_at === null ? null : instant(row.closed_at),
});
const storedRow = (row: Row): StoredTab => ({ ...tab(row), stockDue: row.status === "closed" && row.stock_booked_at === null });

function refuse(error: { message: string; code?: string } | null): void {
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
}

const durableStore: PubTabsStore = {
  // One query, so a tab that closes during the read is in the answer once. A closed time exists only on a tab that is not open.
  async read(venueId, since) {
    const pub = await pubRows(venueId);
    const found = await everyRow((start, end) => beforeStockColumn((columns) => visible(admin().from("pub_tabs").select(columns), pub)
      .neq("status", "void").or(`closed_at.is.null,closed_at.gte."${since}"`).order("id").range(start, end)));
    return (found as unknown as Row[]).map(storedRow);
  },
  // The database looks for the key, counts and inserts under one lock for the pub, so two requests at once cannot pass the limit.
  async open(venueId, accountId, label, key) {
    const { ids, writers } = await pubRows(venueId);
    const { data, error } = await admin().rpc("open_pub_tab", {
      p_venue_id: venueId, p_venue_ids: ids, p_writers: writers, p_written_by: accountId, p_label: label, p_max: TABS_OPEN_MAX, p_key: key,
    });
    refuse(error);
    return data?.[0] ? tab(data[0]) : null;
  },
  // The read only says what the change starts from. The database checks the key, the state and the revision again as it writes.
  async change(venueId, id, revision, key, next) {
    const pub = await pubRows(venueId);
    const found = await beforeStockColumn((columns) => visible(admin().from("pub_tabs").select(`${columns},change_keys`).eq("id", id), pub).limit(1));
    refuse(found.error);
    const row = found.data?.[0] as (Row & { change_keys: string[] }) | undefined;
    if (!row) return { outcome: "missing" };
    const seen = storedRow(row);
    if (row.change_keys.includes(key)) return { outcome: "repeated", tab: seen };
    if (seen.status !== "open" || seen.revision !== revision) return { outcome: "conflict", tab: seen };
    const wanted = next(seen);
    if (wanted === seen) return { outcome: "refused" };
    const { data, error } = await admin().rpc("change_pub_tab", {
      p_venue_ids: pub.ids, p_writers: pub.writers, p_id: id, p_revision: revision, p_status: wanted.status,
      p_lines: wanted.lines as unknown as Json, p_key: key,
    });
    refuse(error);
    const answer = data as { outcome: "saved" | "repeated" | "conflict"; tab: Row } | null;
    return answer ? { outcome: answer.outcome, tab: storedRow(answer.tab) } : { outcome: "missing" };
  },
  // The database marks only a closed tab that this pub holds.
  async booked(venueId, id) {
    const pub = await pubRows(venueId);
    refuse((await admin().rpc("mark_pub_tab_stock_booked", { p_venue_ids: pub.ids, p_writers: pub.writers, p_id: id })).error);
  },
};

export const pubTabsStore = createDualBackendStore(memoryStore, durableStore);

export function __resetPubTabs(): void {
  held = [];
}

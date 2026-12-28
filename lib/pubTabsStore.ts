// A pub's tabs - dual backend (process memory + Supabase, migrations 0345 and 0347).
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
// STOCK LEAVES WHEN THE DRINK GOES ON THE TAB (0347). `change_pub_tab_stock`
// is `change_pub_tab` and the stock of that change in one transaction: a
// `sale` for each drink that goes on, and a put-back of what that tab line
// booked for each drink that comes off or is voided. A close books nothing.
// Before 0347 the store calls `change_pub_tab` and books no stock. No read
// books anything.
//
// Every open and every change carries the key of its attempt. A key the pub
// already took answers what was saved and writes nothing, so a retry after a
// lost reply never opens a second tab or adds a round twice.
//
// Every method THROWS on a hard failure, so a fault never reads as a pub with
// no tabs. `tabsNotReady` says when the throw means the table is not there yet.

import "server-only";

import { createHash, randomUUID } from "crypto";

import { everyRow, pubRows, visible } from "@/lib/pubRows.server";
import { pubStockStore } from "@/lib/pubStockStore";
import { TABS_OPEN_MAX, type Tab, type TabLine } from "@/lib/pubTabs";
import { admin, createDualBackendStore, isMissingDatabaseFunction, missingTables } from "@/lib/storeBackend";
import { tabLineChanges, type TabPour } from "@/lib/tabSales";
import type { Database, Json } from "@/types/database";

/** What a tab becomes, with what the drinks this change adds take from stock (lib/tabSales.ts `tabPours`). */
type TabState = Pick<Tab, "status" | "lines"> & { pours?: readonly TabPour[] };
type TabChanged = { outcome: "saved" | "repeated" | "conflict"; tab: Tab } | { outcome: "missing" | "refused" };
/** A tab remembers the keys of this many of its latest changes. Migration 0345 keeps the same number. */
const KEYS_KEPT = 32;
/** The most tabs one day's read answers: the open ones, and those closed or voided in the day. */
export const DAY_TABS_MAX = 3000;

export type PubTabsStore = {
  /** The open tabs and the tabs closed since `since`, in no order. A void tab is left out. */
  read(venueId: string, since: string): Promise<Tab[]>;
  /**
   * One day of the pub's tabs, in no order: the tabs open now, and the tabs closed or voided from `from` up to `to`.
   * THROWS when the day holds more than DAY_TABS_MAX tabs, so a day's money is never a sum over part of it.
   */
  between(venueId: string, from: string, to: string): Promise<Tab[]>;
  /** The tab this attempt opened, the first time or again. Null when the pub has TABS_OPEN_MAX tabs open. */
  open(venueId: string, accountId: string, label: string, key: string): Promise<Tab | null>;
  /**
   * Writes `next(tab)` only while the tab is open at `revision`. `repeated` is an attempt the tab already
   * took: nothing is written again. `conflict` carries the tab as it stands when another change came first
   * or the tab is no longer open, and nothing is written. `refused` is a `next` that answers the tab it was
   * given. `missing` is a tab this pub does not hold. `accountId` is the member of staff who makes the change:
   * the stock moves of a saved change name them.
   */
  change(venueId: string, accountId: string, id: string, revision: number, key: string, next: (tab: Tab) => TabState): Promise<TabChanged>;
};

const missingTable = missingTables("pub_tabs");
/** True when a store error means migration 0345 is not applied yet. */
export const tabsNotReady = (error: unknown): boolean => missingTable(error) || isMissingDatabaseFunction(error);

/** How the stock record names a tab line: by its drink and its price, as a tab tells its lines apart. */
const lineOf = (line: Pick<TabLine, "field" | "unitPence">) => createHash("md5").update(`${line.field}\u001f${line.unitPence}`).digest("hex");
/** The key of every stock move one change books for one tab line. Migration 0347 writes the same key. */
const stockKey = (tabId: string, line: Pick<TabLine, "field" | "unitPence">, key: string) => `tab:${tabId}:${lineOf(line)}:${key}`;

// ── Memory ───────────────────────────────────────────────────────────────────
type Held = Tab & { venueId: string; writtenBy: string; openKey: string; changeKeys: string[] };
let held: Held[] = [];
/**
 * What each tab line took from each product, in millionths of a tenth: tab, then line, then product. The database
 * reads this from the stock moves themselves (0347), and that is the rule. This copy does not know a count or a
 * change of stock line in between: it puts a drink back on the line the pub uses for the product now.
 */
const poured = new Map<string, Map<string, Map<string, number>>>();

/** The memory half of `change_pub_tab_stock`: a sale for each drink that went on, and a put-back for each that came off. */
async function bookStock(venueId: string, accountId: string, tabId: string, key: string, before: readonly TabLine[], next: TabState): Promise<void> {
  if (next.status === "closed") return;
  const lines = poured.get(tabId) ?? new Map<string, Map<string, number>>();
  poured.set(tabId, lines);
  /** `micro` below zero leaves the stock. */
  const book = async (line: Pick<TabLine, "field" | "unitPence">, product: string, micro: number) => {
    const move = { lineKey: product, kind: micro < 0 ? "sale" as const : "correction" as const, tenths: micro / 1_000_000, key: stockKey(tabId, line, key) };
    // A product the pub's stock list does not hold books nothing, so nothing is kept to put back.
    if (await pubStockStore().move(venueId, accountId, [move]) === 0) return;
    const taken = lines.get(lineOf(line)) ?? new Map<string, number>();
    lines.set(lineOf(line), taken);
    taken.set(product, (taken.get(product) ?? 0) - micro);
  };
  for (const line of tabLineChanges(before, next.status === "open" ? next.lines : [])) {
    for (const [product, micro] of line.now < line.was ? [...(lines.get(lineOf(line)) ?? [])] : []) {
      const back = Math.round((micro * (line.was - line.now)) / line.was);
      if (back > 0) await book(line, product, back);
    }
  }
  for (const pour of next.status === "open" ? next.pours ?? [] : []) await book(pour, pour.product, -pour.micro);
}

async function seenTabs(venueId: string): Promise<Held[]> {
  const { ids, writers } = await pubRows(venueId);
  return held.filter((row) => ids.includes(row.venueId) && writers.includes(row.writtenBy));
}
const shown = ({ id, label, status, lines, revision, openedAt, closedAt }: Held): Tab =>
  ({ id, label, status, lines: lines.map((line) => ({ ...line })), revision, openedAt, closedAt });

const memoryStore: PubTabsStore = {
  async read(venueId, since) {
    return (await seenTabs(venueId))
      .filter((row) => row.status === "open" || (row.status === "closed" && row.closedAt! >= since))
      .map(shown);
  },
  async between(venueId, from, to) {
    const found = (await seenTabs(venueId)).filter((row) => row.closedAt === null || (row.closedAt >= from && row.closedAt < to));
    if (found.length > DAY_TABS_MAX) throw new Error(`More than ${DAY_TABS_MAX} rows`);
    return found.map(shown);
  },
  async open(venueId, accountId, label, key) {
    const seen = await seenTabs(venueId);
    const opened = seen.find((row) => row.openKey === key);
    if (opened) return shown(opened);
    if (seen.filter((row) => row.status === "open").length >= TABS_OPEN_MAX) return null;
    const row: Held = {
      id: randomUUID(), venueId, writtenBy: accountId, openKey: key, changeKeys: [],
      label, status: "open", lines: [], revision: 0, openedAt: new Date().toISOString(), closedAt: null,
    };
    held.push(row);
    return shown(row);
  },
  async change(venueId, accountId, id, revision, key, next) {
    const row = (await pubRows(venueId)).writers.includes(accountId) ? (await seenTabs(venueId)).find((other) => other.id === id) : undefined;
    if (!row) return { outcome: "missing" };
    const seen = shown(row);
    if (row.changeKeys.includes(key)) return { outcome: "repeated", tab: seen };
    if (row.status !== "open" || row.revision !== revision) return { outcome: "conflict", tab: seen };
    const wanted = next(seen);
    if (wanted === seen) return { outcome: "refused" };
    await bookStock(venueId, accountId, id, key, seen.lines, wanted);
    Object.assign(row, {
      status: wanted.status,
      lines: wanted.lines.map((line) => ({ ...line })),
      revision: revision + 1,
      changeKeys: [...row.changeKeys, key].slice(-KEYS_KEPT),
      closedAt: wanted.status === "open" ? null : new Date().toISOString(),
    });
    return { outcome: "saved", tab: shown(row) };
  },
};

// ── Supabase ─────────────────────────────────────────────────────────────────
type Row = Pick<Database["public"]["Tables"]["pub_tabs"]["Row"], "id" | "label" | "status" | "lines" | "revision" | "opened_at" | "closed_at">;
const COLUMNS = "id,label,status,lines,revision,opened_at,closed_at";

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

function refuse(error: { message: string; code?: string } | null): void {
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
}

/**
 * Before migration 0347 the database has no `change_pub_tab_stock`. The store then asks for it again only after this
 * long, so a pub's changes do not each send a call that fails first. A drink that goes on in that time books no
 * stock, and it puts none back when it comes off: a put-back is read from what was booked.
 */
const STOCK_FUNCTION_ASKED_AGAIN_MS = 60_000;
let noStockFunctionUntil = 0;

const durableStore: PubTabsStore = {
  // One query, so a tab that closes during the read is in the answer once. A closed time exists only on a tab that is not open.
  async read(venueId, since) {
    const pub = await pubRows(venueId);
    const found = await everyRow((start, end) => visible(admin().from("pub_tabs").select(COLUMNS), pub)
      .neq("status", "void").or(`closed_at.is.null,closed_at.gte."${since}"`).order("id").range(start, end));
    return found.map(tab);
  },
  // One query for the same reason. The index on the pub, the state and the closed time serves it.
  async between(venueId, from, to) {
    const pub = await pubRows(venueId);
    const found = await everyRow((start, end) => visible(admin().from("pub_tabs").select(COLUMNS), pub)
      .or(`closed_at.is.null,and(closed_at.gte."${from}",closed_at.lt."${to}")`).order("id").range(start, end), DAY_TABS_MAX);
    return found.map(tab);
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
  async change(venueId, accountId, id, revision, key, next) {
    const pub = await pubRows(venueId);
    const found = await visible(admin().from("pub_tabs").select(`${COLUMNS},change_keys`).eq("id", id), pub).limit(1);
    refuse(found.error);
    if (!found.data?.[0]) return { outcome: "missing" };
    const seen = tab(found.data[0]);
    if (found.data[0].change_keys.includes(key)) return { outcome: "repeated", tab: seen };
    if (seen.status !== "open" || seen.revision !== revision) return { outcome: "conflict", tab: seen };
    const wanted = next(seen);
    if (wanted === seen) return { outcome: "refused" };
    const change = {
      p_venue_ids: pub.ids, p_writers: pub.writers, p_id: id, p_revision: revision, p_status: wanted.status,
      p_lines: wanted.lines as unknown as Json, p_key: key,
    };
    let saved = Date.now() < noStockFunctionUntil ? null
      : await admin().rpc("change_pub_tab_stock", { ...change, p_written_by: accountId, p_pours: (wanted.pours ?? []) as unknown as Json });
    if (saved?.error && isMissingDatabaseFunction(saved.error)) {
      noStockFunctionUntil = Date.now() + STOCK_FUNCTION_ASKED_AGAIN_MS;
      saved = null;
    }
    // Before 0347 the tab changes as it did, and no stock moves.
    const { data, error } = saved ?? await admin().rpc("change_pub_tab", change);
    refuse(error);
    const answer = data as { outcome: "saved" | "repeated" | "conflict"; tab: Row } | null;
    return answer ? { outcome: answer.outcome, tab: tab(answer.tab) } : { outcome: "missing" };
  },
};

export const pubTabsStore = createDualBackendStore(memoryStore, durableStore);

export function __resetPubTabs(): void {
  held = [];
  poured.clear();
  noStockFunctionUntil = 0;
}

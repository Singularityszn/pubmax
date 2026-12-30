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
// `sale` for each round that goes on, and for each drink that comes off or is
// voided a put-back of what its own round booked. A close books nothing.
// SERVING WINS: when the stock of a change cannot be booked, the tab change is
// saved all the same and books nothing. Before 0347 the store calls
// `change_pub_tab` and books no stock. No read books anything.
//
// Every open and every change carries the key of its attempt. A key the pub
// already took answers what was saved and writes nothing, so a retry after a
// lost reply never opens a second tab or adds a round twice.
//
// Every method THROWS on a hard failure, so a fault never reads as a pub with
// no tabs. `tabsNotReady` says when the throw means the table is not there yet.

import "server-only";

import { randomUUID } from "crypto";

import { everyRow, pubRows, visible } from "@/lib/pubRows.server";
import { log } from "@/lib/log";
import { memoryKeeper, shiftWrite, type PubWriter } from "@/lib/pubStaffStore";
import type { StockMove } from "@/lib/pubStock";
import { heldMovesSinceCount, pubStockStore } from "@/lib/pubStockStore";
import { TABS_OPEN_MAX, type Tab, type TabLine } from "@/lib/pubTabs";
import { admin, createDualBackendStore, isMissingDatabaseFunction, missingTables } from "@/lib/storeBackend";
import { changeHeldRounds, clearHeldRounds, tabStockLineKey } from "@/lib/tabPourEvidence.server";
import { tabLineChanges, tabPutBack, tabPutBackKey, tabSaleKey, type TabPour, type PubRecipes } from "@/lib/tabSales";
import type { Database, Json } from "@/types/database";

/** What a tab becomes, with what the drinks this change adds take from stock (lib/tabSales.ts `tabPours`). */
type TabState = Pick<Tab, "status" | "lines"> & { pours?: readonly TabPour[]; specs?: PubRecipes["specs"] };
type TabChanged = { outcome: "saved" | "repeated" | "conflict"; tab: Tab } | { outcome: "missing" | "refused" };
/** A tab remembers the keys of this many of its latest changes. Migration 0345 keeps the same number. */
const KEYS_KEPT = 32;
/** The most tabs one day's read answers: the open ones, and those closed or voided in the day. */
const DAY_TABS_MAX = 3000;

export type PubTabsStore = {
  /** The open tabs and, unless `since` is null, the tabs closed since then, in no order. A void tab is left out. */
  read(venueId: string, since: string | null): Promise<Tab[]>;
  /**
   * One day of the pub's tabs, in no order: the tabs open now, and the tabs closed or voided from `from` up to `to`.
   * THROWS when the day holds more than DAY_TABS_MAX tabs, so a day's money is never a sum over part of it.
   */
  between(venueId: string, from: string, to: string): Promise<Tab[]>;
  /** The tab this attempt opened, the first time or again. Null when the pub has TABS_OPEN_MAX tabs open. */
  open(venueId: string, accountId: PubWriter, label: string, key: string): Promise<Tab | null>;
  /**
   * Writes `next(tab)` only while the tab is open at `revision`. `repeated` is an attempt the tab already
   * took: nothing is written again. `conflict` carries the tab as it stands when another change came first
   * or the tab is no longer open, and nothing is written. `refused` is a `next` that answers the tab it was
   * given. `missing` is a tab this pub does not hold. `accountId` is the member of staff who makes the change:
   * the stock moves of a saved change name them.
   */
  change(venueId: string, accountId: PubWriter, id: string, revision: number, key: string, next: (tab: Tab) => TabState): Promise<TabChanged>;
};

const missingTable = missingTables("pub_tabs");
/** True when a store error means migration 0345 is not applied yet. */
export const tabsNotReady = (error: unknown): boolean => missingTable(error) || isMissingDatabaseFunction(error);

/** A tab line that holds fewer drinks after a change puts stock back. */
const putsBack = (before: readonly TabLine[], next: TabState) =>
  next.status === "void" || (next.status === "open" && tabLineChanges(before, next.lines).some((line) => line.now < line.was));

// ── Memory ───────────────────────────────────────────────────────────────────
type Held = Tab & { venueId: string; writtenBy: string; openKey: string; changeKeys: string[] };
let held: Held[] = [];

/**
 * The memory half of `change_pub_tab_stock`, by the same rules: a sale for each round that went on, and for each tab
 * line that came down a returned sale of what its newest rounds booked since the stock line's last count
 * (lib/tabSales.ts `tabPutBack`). A fault here never stops the tab change.
 */
async function bookStock(venueId: string, accountId: string, tabId: string, key: string, before: readonly TabLine[], next: TabState): Promise<void> {
  if (next.status === "closed") return;
  const changes = tabLineChanges(before, next.status === "open" ? next.lines : []);
  changeHeldRounds(tabId, key, changes, ({ field, unitPence }) => {
    const parts = next.specs?.find(row => row.field === field)?.parts ?? [];
    const recipeMl = Object.fromEntries(parts.map(part => [part.productKey, part.ml]));
    const pours = next.pours?.filter(row => row.field === field && row.unitPence === unitPence) ?? [];
    const intended: Record<string, number> = {};
    for (const row of pours) intended[row.product] = (intended[row.product] ?? 0) + row.micro;
    return { expected: Object.keys({ ...recipeMl, ...intended }), recipeMl, intended };
  });
  const moves: StockMove[] = [];
  const booked = changes.some((line) => line.now < line.was) ? await heldMovesSinceCount(venueId, `tab:${tabId}:`) : [];
  for (const line of changes.filter((row) => row.now < row.was)) {
    for (const stock of booked) {
      const mine = stock.moves.filter((move) => move.key.startsWith(`tab:${tabId}:${tabStockLineKey(line)}:`));
      const micro = tabPutBack(mine.map((move) => ({ seq: move.seq, key: move.key, micro: Math.round(move.tenths * 1_000_000) })), line.now);
      if (micro > 0) moves.push({ lineId: stock.lineId, lineKey: stock.lineKey, kind: "sale", tenths: micro / 1_000_000, key: tabPutBackKey(tabId, tabStockLineKey(line), line.now, key) });
    }
  }
  for (const pour of next.status === "open" ? next.pours ?? [] : []) {
    const line = changes.find((row) => row.field === pour.field && row.unitPence === pour.unitPence && row.now > row.was);
    if (line) moves.push({ lineKey: pour.product, kind: "sale", tenths: -pour.micro / 1_000_000, key: tabSaleKey(tabId, tabStockLineKey(line), line.was + 1, line.now, key) });
  }
  if (moves.length > 0) await pubStockStore().move(venueId, accountId, moves);
}

/**
 * One piece of work at a time for each `name`, as a row lock gives: a second one must not read what the first is
 * about to write. A change to a tab books its stock between the revision check and the write.
 */
const turns = new Map<string, Promise<unknown>>();
async function inTurn<T>(name: string, work: () => Promise<T>): Promise<T> {
  const earlier = turns.get(name);
  const mine = (async () => {
    await earlier?.catch(() => {});
    return work();
  })();
  turns.set(name, mine);
  try {
    return await mine;
  } finally {
    if (turns.get(name) === mine) turns.delete(name);
  }
}

/** Only return agreement. The operator must never receive a former keeper's tabs. */
export function heldTabsMatch({ ids, writers }: Awaited<ReturnType<typeof pubRows>>, from: string, to: string, closed: string[]) {
  const tabs = held.filter(row => ids.includes(row.venueId));
  if (tabs.some(row => row.status === "open" && row.openedAt < to)) return false;
  const keys = tabs.filter(row => row.status === "closed" && row.closedAt! >= from && row.closedAt! < to)
    .map(row => row.id).sort();
  return keys.length === closed.length && keys.every((id, i) => id === closed[i])
    && !tabs.some(row => row.status === "closed" && row.closedAt! >= from && row.closedAt! < to && !writers.includes(row.writtenBy));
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
      .filter((row) => row.status === "open" || (since !== null && row.status === "closed" && row.closedAt! >= since))
      .map(shown);
  },
  async between(venueId, from, to) {
    const found = (await seenTabs(venueId)).filter((row) => row.closedAt === null || (row.closedAt >= from && row.closedAt < to));
    if (found.length > DAY_TABS_MAX) throw new Error(`More than ${DAY_TABS_MAX} rows`);
    return found.map(shown);
  },
  // The pub's opens take turns, as `open_pub_tab` locks the pub: an attempt sent twice at one instant opens one tab, and two cannot pass the limit together.
  open: (venueId, writer, label, key) => inTurn(`open:${venueId}`, async () => {
    const seen = await seenTabs(venueId);
    const accountId = await memoryKeeper(writer, venueId);
    const opened = seen.find((row) => row.openKey === key);
    if (opened) return shown(opened);
    if (seen.filter((row) => row.status === "open").length >= TABS_OPEN_MAX) return null;
    const row: Held = {
      id: randomUUID(), venueId, writtenBy: accountId, openKey: key, changeKeys: [],
      label, status: "open", lines: [], revision: 0, openedAt: new Date().toISOString(), closedAt: null,
    };
    held.push(row);
    return shown(row);
  }),
  change: (venueId, writer, id, revision, key, next) => inTurn(id, async () => {
    const visibleTabs = await seenTabs(venueId);
    const pub = await pubRows(venueId);
    const accountId = await memoryKeeper(writer, venueId);
    const row = pub.writers.includes(accountId) ? visibleTabs.find((other) => other.id === id) : undefined;
    if (!row) return { outcome: "missing" };
    const seen = shown(row);
    if (row.changeKeys.includes(key)) return { outcome: "repeated", tab: seen };
    if (row.status !== "open" || row.revision !== revision) return { outcome: "conflict", tab: seen };
    const wanted = next(seen);
    if (wanted === seen) return { outcome: "refused" };
    await bookStock(venueId, accountId, id, key, seen.lines, wanted).catch((error: unknown) => {
      log("error", "business.tab_stock_not_booked", { error: error instanceof Error ? error.message : String(error) });
    });
    Object.assign(row, {
      status: wanted.status,
      lines: wanted.lines.map((line) => ({ ...line })),
      revision: revision + 1,
      changeKeys: [...row.changeKeys, key].slice(-KEYS_KEPT),
      closedAt: wanted.status === "open" ? null : new Date().toISOString(),
    });
    return { outcome: "saved", tab: shown(row) };
  }),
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
 * long, so a pub's rounds do not each send a call that fails first. A drink that goes on in that time books no
 * stock. ONLY A CHANGE THAT PUTS NOTHING BACK USES THIS MEMORY: a round or a close. A drink that comes off and a
 * void always ask for the function, because another server may have booked the drink through it already.
 */
const STOCK_FUNCTION_ASKED_AGAIN_MS = 60_000;
let noStockFunctionUntil = 0;

const durableStore: PubTabsStore = {
  // One query, so a tab that closes during the read is in the answer once. A closed time exists only on a tab that is not open.
  async read(venueId, since) {
    const pub = await pubRows(venueId);
    const found = await everyRow((start, end) => {
      const seen = visible(admin().from("pub_tabs").select(COLUMNS), pub);
      return (since === null ? seen.eq("status", "open") : seen.neq("status", "void").or(`closed_at.is.null,closed_at.gte."${since}"`)).order("id").range(start, end);
    });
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
    if (typeof accountId !== "string") {
      const opened = await shiftWrite(accountId, { ids, writers }, "open", { p_label: label, p_max: TABS_OPEN_MAX, p_key: key });
      return opened ? tab(opened as Row) : null;
    }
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
    const pours = (wanted.pours ?? []) as unknown as Json;
    if ((typeof accountId !== "string" || Date.now() >= noStockFunctionUntil || putsBack(seen.lines, wanted))
        && wanted.status === "open" && tabLineChanges(seen.lines, wanted.lines).some(item => item.now > item.was)) {
      const actor = typeof accountId === "string" ? { p_actor: accountId } : { p_actor: accountId.actor, p_grant: accountId.grant };
      // Zero-volume rows carry recipe evidence, including ingredients with no known pack size.
      // The stock ledger only books positive pours.
      const evidence = tabLineChanges(seen.lines, wanted.lines).flatMap(({ field, unitPence, now, was }) =>
        now > was ? wanted.specs?.find(spec => spec.field === field)?.parts.map(({ productKey, ml }) =>
          ({ field, unitPence, product: productKey, micro: 0, ml })) ?? [] : []);
      const { data, error } = await admin().rpc("record_till_round", {
        ...change, ...actor, p_pours: [...(wanted.pours ?? []), ...evidence] as unknown as Json,
      });
      if (!error || !isMissingDatabaseFunction(error)) {
        refuse(error);
        noStockFunctionUntil = 0;
        const answer = data as { outcome: "saved" | "repeated" | "conflict"; tab: Row } | null;
        return answer ? { outcome: answer.outcome, tab: tab(answer.tab) } : { outcome: "missing" };
      }
    }
    // Before 0350 each role still goes through its original guarded write.
    if (typeof accountId !== "string") {
      const answer = await shiftWrite(accountId, pub, "change", { ...change, p_pours: pours }) as { outcome: "saved" | "repeated" | "conflict"; tab: Row } | null;
      return answer ? { outcome: answer.outcome, tab: tab(answer.tab) } : { outcome: "missing" };
    }
    let saved = Date.now() < noStockFunctionUntil && !putsBack(seen.lines, wanted) ? null
      : await admin().rpc("change_pub_tab_stock", { ...change, p_written_by: accountId, p_pours: pours });
    if (saved?.error && isMissingDatabaseFunction(saved.error)) {
      noStockFunctionUntil = Date.now() + STOCK_FUNCTION_ASKED_AGAIN_MS;
      saved = null;
    } else if (saved) {
      noStockFunctionUntil = 0;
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
  clearHeldRounds();
  held = [];
  noStockFunctionUntil = 0;
}

// A pub's tabs - dual backend (process memory + Supabase, migration 0345).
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
// Every method THROWS on a hard failure, so a fault never reads as a pub with
// no tabs. `tabsNotReady` says when the throw means the table is not there yet.

import "server-only";

import { randomUUID } from "crypto";

import { everyRow, pubRows, visible } from "@/lib/pubRows.server";
import { TABS_OPEN_MAX, type Tab, type TabLine } from "@/lib/pubTabs";
import { admin, createDualBackendStore, isMissingDatabaseFunction, missingTables } from "@/lib/storeBackend";
import type { Database, Json } from "@/types/database";

type TabState = Pick<Tab, "status" | "lines">;
type TabChanged = { outcome: "saved" | "repeated" | "conflict"; tab: Tab } | { outcome: "missing" | "refused" };
/** A tab remembers the keys of this many of its latest changes. Migration 0345 keeps the same number. */
const KEYS_KEPT = 32;

export type PubTabsStore = {
  /** The open tabs and the tabs closed since `since`, in no order. A void tab is left out. */
  read(venueId: string, since: string): Promise<Tab[]>;
  /** The tab this attempt opened, the first time or again. Null when the pub has TABS_OPEN_MAX tabs open. */
  open(venueId: string, accountId: string, label: string, key: string): Promise<Tab | null>;
  /**
   * Writes `next(tab)` only while the tab is open at `revision`. `repeated` is an attempt the tab already
   * took: nothing is written again. `conflict` carries the tab as it stands when another change came first
   * or the tab is no longer open, and nothing is written. `refused` is a `next` that answers the tab it was
   * given. `missing` is a tab this pub does not hold.
   */
  change(venueId: string, id: string, revision: number, key: string, next: (tab: Tab) => TabState): Promise<TabChanged>;
};

const missingTable = missingTables("pub_tabs");
/** True when a store error means migration 0345 is not applied yet. */
export const tabsNotReady = (error: unknown): boolean => missingTable(error) || isMissingDatabaseFunction(error);

// ── Memory ───────────────────────────────────────────────────────────────────
type Held = Tab & { venueId: string; writtenBy: string; openKey: string; changeKeys: string[] };
let held: Held[] = [];

/** One piece of work at a time for each `name`, as a row lock gives: a second one must not read what the first is about to write. */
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
  // The pub's opens take turns, as `open_pub_tab` locks the pub: an attempt sent twice at one instant opens one tab, and two cannot pass the limit together.
  open: (venueId, accountId, label, key) => inTurn(`open:${venueId}`, async () => {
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
  }),
  async change(venueId, id, revision, key, next) {
    const row = (await seenTabs(venueId)).find((other) => other.id === id);
    if (!row) return { outcome: "missing" };
    const seen = shown(row);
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

const durableStore: PubTabsStore = {
  // One query, so a tab that closes during the read is in the answer once. A closed time exists only on a tab that is not open.
  async read(venueId, since) {
    const pub = await pubRows(venueId);
    const found = await everyRow((start, end) => visible(admin().from("pub_tabs").select(COLUMNS), pub)
      .neq("status", "void").or(`closed_at.is.null,closed_at.gte."${since}"`).order("id").range(start, end));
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
  async change(venueId, id, revision, key, next) {
    const pub = await pubRows(venueId);
    const found = await visible(admin().from("pub_tabs").select(`${COLUMNS},change_keys`).eq("id", id), pub).limit(1);
    refuse(found.error);
    if (!found.data?.[0]) return { outcome: "missing" };
    const seen = tab(found.data[0]);
    if (found.data[0].change_keys.includes(key)) return { outcome: "repeated", tab: seen };
    if (seen.status !== "open" || seen.revision !== revision) return { outcome: "conflict", tab: seen };
    const wanted = next(seen);
    if (wanted === seen) return { outcome: "refused" };
    const { data, error } = await admin().rpc("change_pub_tab", {
      p_venue_ids: pub.ids, p_writers: pub.writers, p_id: id, p_revision: revision, p_status: wanted.status,
      p_lines: wanted.lines as unknown as Json, p_key: key,
    });
    refuse(error);
    const answer = data as { outcome: "saved" | "repeated" | "conflict"; tab: Row } | null;
    return answer ? { outcome: answer.outcome, tab: tab(answer.tab) } : { outcome: "missing" };
  },
};

export const pubTabsStore = createDualBackendStore(memoryStore, durableStore);

export function __resetPubTabs(): void {
  held = [];
}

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
// Every method THROWS on a hard failure, so a fault never reads as a pub with
// no tabs. `tabsNotReady` says when the throw means the table is not there yet.

import "server-only";

import { randomUUID } from "crypto";

import { everyRow, pubRows, visible } from "@/lib/pubRows.server";
import { TABS_OPEN_MAX, type Tab, type TabLine } from "@/lib/pubTabs";
import { admin, createDualBackendStore, isMissingDatabaseFunction, missingTables } from "@/lib/storeBackend";
import type { Database, Json } from "@/types/database";

type TabState = Pick<Tab, "status" | "lines">;
type TabChanged = { outcome: "saved" | "conflict"; tab: Tab } | { outcome: "missing" | "refused" };

export type PubTabsStore = {
  /** The open tabs and the tabs closed since `since`, in no order. A void tab is left out. */
  read(venueId: string, since: string): Promise<Tab[]>;
  /** Null when the pub has TABS_OPEN_MAX tabs open. */
  open(venueId: string, accountId: string, label: string): Promise<Tab | null>;
  /**
   * Writes `next(tab)` only while the tab is open at `revision`. `conflict` carries the tab as it stands
   * when another change came first or the tab is no longer open, and nothing is written. `refused` is a
   * `next` that answers the tab it was given. `missing` is a tab this pub does not hold.
   */
  change(venueId: string, id: string, revision: number, next: (tab: Tab) => TabState): Promise<TabChanged>;
};

const missingTable = missingTables("pub_tabs");
/** True when a store error means migration 0341 is not applied yet. */
export const tabsNotReady = (error: unknown): boolean => missingTable(error) || isMissingDatabaseFunction(error);

// ── Memory ───────────────────────────────────────────────────────────────────
type Held = Tab & { venueId: string; writtenBy: string };
let held: Held[] = [];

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
  async open(venueId, accountId, label) {
    if ((await seenTabs(venueId)).filter((row) => row.status === "open").length >= TABS_OPEN_MAX) return null;
    const row: Held = { id: randomUUID(), venueId, writtenBy: accountId, label, status: "open", lines: [], revision: 0, openedAt: new Date().toISOString(), closedAt: null };
    held.push(row);
    return shown(row);
  },
  async change(venueId, id, revision, next) {
    const row = (await seenTabs(venueId)).find((other) => other.id === id);
    if (!row) return { outcome: "missing" };
    const seen = shown(row);
    if (row.status !== "open" || row.revision !== revision) return { outcome: "conflict", tab: seen };
    const wanted = next(seen);
    if (wanted === seen) return { outcome: "refused" };
    Object.assign(row, {
      status: wanted.status,
      lines: wanted.lines.map((line) => ({ ...line })),
      revision: revision + 1,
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
  async read(venueId, since) {
    const pub = await pubRows(venueId);
    const from = () => visible(admin().from("pub_tabs").select(COLUMNS), pub);
    const [open, closed] = await Promise.all([
      everyRow((start, end) => from().eq("status", "open").order("id").range(start, end)),
      everyRow((start, end) => from().eq("status", "closed").gte("closed_at", since).order("id").range(start, end)),
    ]);
    return [...open, ...closed].map(tab);
  },
  // The database counts and inserts under one lock for the pub, so two requests at once cannot pass the limit.
  async open(venueId, accountId, label) {
    const { ids, writers } = await pubRows(venueId);
    const { data, error } = await admin().rpc("open_pub_tab", {
      p_venue_id: venueId, p_venue_ids: ids, p_writers: writers, p_written_by: accountId, p_label: label, p_max: TABS_OPEN_MAX,
    });
    refuse(error);
    return data?.[0] ? tab(data[0]) : null;
  },
  // The read only says what the change starts from. The database checks the state and the revision again as it writes.
  async change(venueId, id, revision, next) {
    const pub = await pubRows(venueId);
    const found = await visible(admin().from("pub_tabs").select(COLUMNS).eq("id", id), pub).limit(1);
    refuse(found.error);
    if (!found.data?.[0]) return { outcome: "missing" };
    const seen = tab(found.data[0]);
    if (seen.status !== "open" || seen.revision !== revision) return { outcome: "conflict", tab: seen };
    const wanted = next(seen);
    if (wanted === seen) return { outcome: "refused" };
    const { data, error } = await admin().rpc("change_pub_tab", {
      p_venue_ids: pub.ids, p_writers: pub.writers, p_id: id, p_revision: revision, p_status: wanted.status, p_lines: wanted.lines as unknown as Json,
    });
    refuse(error);
    const answer = data as { changed: boolean; tab: Row } | null;
    return answer ? { outcome: answer.changed ? "saved" : "conflict", tab: tab(answer.tab) } : { outcome: "missing" };
  },
};

export const pubTabsStore = createDualBackendStore(memoryStore, durableStore);

export function __resetPubTabs(): void {
  held = [];
}

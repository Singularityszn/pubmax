import "server-only";

import type { Database } from "@/types/database";
import type { TradingDay } from "@/lib/dayBook";
import { pubRows, sameAuthors, visible, type PubRows } from "@/lib/pubRows.server";
import { heldCostVersion } from "@/lib/pubCostsStore";
import { onHandTenths } from "@/lib/pubStock";
import { heldWasteGap, heldWasteIds, holdTillMoves, pubStockStore } from "@/lib/pubStockStore";
import { heldTabsMatch } from "@/lib/pubTabsStore";
import { heldTabRounds, type TabRound } from "@/lib/tabPourEvidence.server";
import type { DrinksProfit, TillReport } from "@/lib/pubTill";
import { admin, createDualBackendStore, isMissingDatabaseFunction, missingTables } from "@/lib/storeBackend";

export type TillMove = { id: string; product: string; micro: number; counted: boolean };
type FinalReport = TillReport & { profit: DrinksProfit };
type Result = "saved" | "exists" | "changed";
type Store = {
  read(venue: string, day: string): Promise<FinalReport | null>;
  tabsMatch(venue: string, day: TradingDay, closed: string[]): Promise<boolean>;
  wasteGap(venue: string, day: string): Promise<boolean>;
  pours(tabs: string[]): Promise<TabRound[]>;
  costVersion(pub: PubRows, day: TradingDay): Promise<string>;
  save(venue: string, writer: string, day: TradingDay, report: FinalReport, moves: TillMove[], closed: string[], version: string, authors: PubRows): Promise<Result>;
  differences(ids: string[], day: TradingDay): Promise<Map<string, number | null>>;
};

const missing = missingTables("pub_till_days", "pub_till_waste_gaps");
export const tillNotReady = (error: unknown) => missing(error) || isMissingDatabaseFunction(error);

const held: { venue: string; writer: string; report: FinalReport; day: TradingDay; counted: Map<string, number> }[] = [];
const reportOf = ({ ids, writers }: PubRows, day: string) =>
  held.find((row) => ids.includes(row.venue) && writers.includes(row.writer) && row.report.day === day)?.report ?? null;

const heldVersion = (pub: PubRows, day: TradingDay) =>
  JSON.stringify([heldCostVersion(pub), heldWasteIds(pub, day.from, day.to)]);

const memory: Store = {
  async read(venue, day) {
    return reportOf(await pubRows(venue), day);
  },
  async tabsMatch(venue, day, closed) {
    const pub = await pubRows(venue);
    return !held.some(entry => pub.ids.includes(entry.venue) && entry.day.day === day.day)
      && heldTabsMatch(pub, day.from, day.to, closed);
  },
  async wasteGap(venue, day) { return heldWasteGap(await pubRows(venue), day); },
  async pours(tabs) { return heldTabRounds(tabs); },
  async costVersion(pub, day) { return heldVersion(pub, day); },
  async save(venue, writer, day, report, moves, closed, version, authors) {
    const pub = await pubRows(venue);
    if (!sameAuthors(authors, pub)) return "changed";
    if (!pub.writers.includes(writer) || !heldTabsMatch(pub, day.from, day.to, closed)) return "changed";
    if (held.some((entry) => pub.ids.includes(entry.venue) && entry.day.day === day.day)) return reportOf(pub, day.day) ? "exists" : "changed";
    if (report.profit.waste !== null && heldWasteGap(pub, day.day)) return "changed";
    if (heldVersion(pub, day) !== version) return "changed";
    const result = holdTillMoves(pub, day, moves);
    if (result === "saved") held.push({
      venue: pub.ids[0]!, writer, report, day, counted: new Map(moves.filter((move) => move.counted).map((move) => [move.id, move.micro])),
    });
    return result;
  },
  async differences(ids, day) {
    const differences = new Map<string, number | null>();
    for (const id of ids) {
      const history = await pubStockStore().moves(id, { through: Number.MAX_SAFE_INTEGER });
      let previous: number | null = null;
      let since = "";
      let moved = 0;
      for (const move of history.reverse()) {
        if (move.kind !== "count") {
          moved += move.tenths;
          continue;
        }
        if (previous !== null && move.at >= day.from && move.at < day.to && differences.get(id) !== null) {
          const reports = held.filter((row) => row.counted.has(id) && row.day.to > since && row.day.from < move.at);
          if (reports.some((row) => row.day.from <= since || row.day.to > move.at)) differences.set(id, null);
          else {
            const used = reports.reduce((sum, row) => sum + row.counted.get(id)!, 0);
            const expected = onHandTenths(previous, (Math.round(moved * 1e6) - used) / 1e6)!;
            differences.set(id, (differences.get(id) ?? 0) + move.tenths - expected);
          }
        }
        previous = move.tenths;
        since = move.at;
        moved = 0;
      }
    }
    return differences;
  },
};

const durable: Store = {
  async costVersion({ ids, writers }, day) {
    const { data, error } = await admin().rpc("pub_till_cost_version", { p_venues: ids, p_writers: writers, p_day: day.day });
    if (error) throw error;
    if (!data) throw new Error("Cannot check till costs");
    return data;
  },
  async read(venue, day) {
    const { data, error } = await visible(admin().from("pub_till_days").select("report"), await pubRows(venue))
      .eq("trading_day", day).maybeSingle();
    if (error) throw error;
    return data?.report as FinalReport ?? null;
  },
  async tabsMatch(venue, day, closed) {
    const { ids } = await pubRows(venue);
    const { data, error } = await admin().rpc("pub_till_tabs_match", { p_venues: ids, p_day: day.day, p_closed: closed });
    if (error) throw error;
    return data === true;
  },
  async wasteGap(venue, day) {
    const { ids, writers } = await pubRows(venue);
    const { data, error } = await admin().rpc("pub_till_waste_unknown", { p_venues: ids, p_writers: writers, p_day: day });
    if (error) throw error;
    return data !== false;
  },
  async pours(tabs) {
    const { data, error } = await admin().rpc("pub_till_pours", { p_tabs: tabs });
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error("Cannot check the stock of the closed tabs");
    return data as TabRound[];
  },
  async save(venue, writer, day, report, moves, closed, version, authors) {
    const pub = await pubRows(venue);
    if (!sameAuthors(authors, pub)) return "changed";
    const { ids, writers } = pub;
    const { data, error } = await admin().rpc("save_pub_till_day", {
      p_venue_id: ids[0]!, p_venue_ids: ids, p_writers: writers, p_written_by: writer, p_day: day.day,
      p_report: report, p_moves: moves, p_closed: closed, p_cost_version: version,
    });
    if (error) throw error;
    if (data === "saved" || data === "changed" || data === "exists") return data;
    throw new Error("Unexpected till result");
  },
  async differences(ids, day) {
    const { data, error } = await admin().rpc("pub_till_differences", { p_lines: ids, p_from: day.from, p_to: day.to });
    if (error) throw error;
    type Differences = Database["public"]["Functions"]["pub_till_differences"]["Returns"];
    return new Map(((data ?? []) as Differences).map((row) => [row.line_id, row.difference === null ? null : Number(row.difference)]));
  },
};

export const pubTillStore = createDualBackendStore(memory, durable);

export function __resetPubTill() { held.length = 0; }

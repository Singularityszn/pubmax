import "server-only";

import { readBusinessNights } from "@/lib/businessNights.server";
import {
  dayNeeds, dayNights, dayStock, dayTables, dayTabs, tradingDayAt, type DayBook, type DayPart, type TradingDay,
} from "@/lib/dayBook";
import { currencyForVenueId } from "@/lib/formatGbp";
import { log } from "@/lib/log";
import { pubStockStore, stockNotReady } from "@/lib/pubStockStore";
import { pubTabsStore, tabsNotReady } from "@/lib/pubTabsStore";
import { tableRequestsStore } from "@/lib/tableRequestsStore";

/** One part of the day. A read that fails is logged and the part says so: it never stops the other parts. */
async function part<T>(name: string, read: () => Promise<T>, notReady: (error: unknown) => boolean = () => false): Promise<DayPart<T>> {
  try {
    return { ready: true, ...(await read()) };
  } catch (error) {
    if (notReady(error)) return { ready: false, failed: false };
    log("error", "business.day_part_failed", { part: name, error: error instanceof Error ? error.message : String(error) });
    return { ready: false, failed: true };
  }
}

/**
 * One trading day of one pub, for its verified operator. It writes nothing and adds no table: it reads the tabs
 * (0345), the stock record (0333, 0344), the table requests and what the pub sent. Each part is read by its own
 * store, so a later operator reads none of an earlier operator's tabs or stock.
 *
 * WHAT IT COSTS: the tabs are one query (the open ones, and those closed or voided in the day, DAY_TABS_MAX at most).
 * The stock is the pub's lines (STOCK_LINES_MAX at most), their figures now, and the day's moves (DAY_MOVES_MAX at
 * most, a thousand to a page). The table requests and what the pub sent are one bounded query each. No query runs
 * for each row.
 */
export async function readDayBook(venueId: string, day: TradingDay, now: Date = new Date()): Promise<DayBook> {
  const today = day.day === tradingDayAt(now).day;
  const [tabs, stock, tables, nights] = await Promise.all([
    part("tabs", async () => dayTabs(await pubTabsStore().between(venueId, day.from, day.to), day, today), tabsNotReady),
    part("stock", async () => {
      const lines = await pubStockStore().read(venueId);
      return dayStock(lines, await pubStockStore().movedBetween(lines.map((line) => line.id), day.from, day.to), today);
    }, stockNotReady),
    part("tables", async () => {
      const read = await tableRequestsStore().listEmailedForVenue(venueId);
      if (read.status !== "ready") throw new Error("Table requests unavailable");
      return dayTables(read.requests, day, now, today);
    }),
    part("nights", async () => ({ nights: dayNights(await readBusinessNights(venueId, now.getTime()), day, today) })),
  ]);
  return { ...day, today, currency: currencyForVenueId(venueId), tabs, stock, tables, nights, needs: dayNeeds({ tabs, stock, tables }) };
}

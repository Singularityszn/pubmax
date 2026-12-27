import "server-only";

import { appendStockMoves } from "@/lib/businessStock.server";
import { currencyForVenueId } from "@/lib/formatGbp";
import { log } from "@/lib/log";
import { SPIRIT_MEASURE_ML } from "@/lib/pubCosts";
import { costsNotReady, pubCostsStore } from "@/lib/pubCostsStore";
import { stockNotReady } from "@/lib/pubStockStore";
import { changeTab, nightTotals, tabTotalPence, tradingNightStart, type BusinessTabs, type Tab, type TabChange } from "@/lib/pubTabs";
import { pubTabsStore, tabsNotReady, type StoredTab } from "@/lib/pubTabsStore";
import { tabSaleMoves, type PubRecipes } from "@/lib/tabSales";

type TabWithTotal = BusinessTabs["open"][number];
type TabOutcome = { outcome: "saved" | "repeated" | "conflict"; tab: TabWithTotal } | { outcome: "missing" | "refused" };

/** The tab as a screen reads it. Each field is named, so nothing the server holds about a tab goes out by accident. */
export const withTotal = ({ id, label, status, lines, revision, openedAt, closedAt }: Tab): TabWithTotal =>
  ({ id, label, status, lines, revision, openedAt, closedAt, totalPence: tabTotalPence(lines) });

/** How the pub pours its drinks. Null before the cost tables (0332) or the ingredients table (0343) exist. */
async function pubRecipes(venueId: string): Promise<PubRecipes | null> {
  const costs = await pubCostsStore().read(venueId).catch((error: unknown) => {
    if (costsNotReady(error)) return null;
    throw error;
  });
  if (!costs || costs.specs === null) return null;
  const { links, specs, draughtLossPercent } = costs;
  return { links, specs, draughtLossPercent, spiritMeasureMl: costs.spiritMeasureMl ?? SPIRIT_MEASURE_ML[currencyForVenueId(venueId)] };
}

/**
 * THE STOCK SEAM. Books on the stock record what each closed tab sold, then marks the tab. It NEVER THROWS: the tab
 * is closed whatever happens here. A tab stays due when a write fails, and the next read of the pub's tabs comes back
 * here with the same keys, so the record books each sale once. A tab with nothing to book is marked too: no recipe,
 * no stock list, or no stock record yet (before migration 0340 or 0343). A void tab is never due.
 */
async function bookSales(venueId: string, accountId: string, tabs: readonly StoredTab[]): Promise<void> {
  const due = tabs.filter((tab) => tab.stockDue);
  if (due.length === 0) return;
  try {
    const recipes = await pubRecipes(venueId);
    for (const tab of due) {
      const moves = recipes ? tabSaleMoves(tab, recipes) : [];
      if (moves.length > 0) {
        await appendStockMoves(venueId, accountId, moves).catch((error: unknown) => {
          if (!stockNotReady(error)) throw error;
        });
      }
      await pubTabsStore().booked(venueId, tab.id);
    }
  } catch (error) {
    log("error", "business.tab_stock_failed", { error: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * The pub's open tabs and what it sold tonight, for the operator `accountId`. THROWS when they cannot be read, except
 * before migration 0341, which reads as not ready. A closed tab whose sale is not on the stock record is booked here.
 */
export async function readBusinessTabs(venueId: string, accountId: string, now: Date = new Date()): Promise<BusinessTabs> {
  const currency = currencyForVenueId(venueId);
  let tabs: StoredTab[];
  try {
    tabs = await pubTabsStore().read(venueId, tradingNightStart(now).toISOString());
  } catch (error) {
    if (tabsNotReady(error)) return { ready: false, currency, open: [], closed: [], night: nightTotals([]) };
    throw error;
  }
  await bookSales(venueId, accountId, tabs);
  const closed = tabs.filter((tab) => tab.status === "closed").sort((a, b) => b.closedAt!.localeCompare(a.closedAt!));
  return {
    ready: true,
    currency,
    open: tabs.filter((tab) => tab.status === "open").sort((a, b) => a.openedAt.localeCompare(b.openedAt)).map(withTotal),
    closed: closed.map(withTotal),
    night: nightTotals(closed),
  };
}

/**
 * One change to one tab by the operator `accountId`, for the caller that read it at `revision`. `key` names the
 * attempt. The answers are the store's. A close books the tab's sale on the stock record, and so does a retry that
 * finds the tab closed and its sale not booked.
 */
export async function changeBusinessTab(venueId: string, accountId: string, id: string, revision: number, key: string, change: TabChange): Promise<TabOutcome> {
  const answer = await pubTabsStore().change(venueId, id, revision, key, (tab) => changeTab(tab, change));
  if (!("tab" in answer)) return answer;
  await bookSales(venueId, accountId, [answer.tab]);
  return { outcome: answer.outcome, tab: withTotal(answer.tab) };
}

import "server-only";

import { currencyForVenueId } from "@/lib/formatGbp";
import { changeTab, nightTotals, tabTotalPence, tradingNightStart, type BusinessTabs, type Tab, type TabChange } from "@/lib/pubTabs";
import { pubTabsStore, tabsNotReady } from "@/lib/pubTabsStore";

type TabWithTotal = BusinessTabs["open"][number];
type TabOutcome = { outcome: "saved" | "repeated" | "conflict"; tab: TabWithTotal } | { outcome: "missing" | "refused" };

export const withTotal = (tab: Tab): TabWithTotal => ({ ...tab, totalPence: tabTotalPence(tab.lines) });

/** The pub's open tabs and what it sold tonight. THROWS when they cannot be read, except before migration 0341, which reads as not ready. */
export async function readBusinessTabs(venueId: string, now: Date = new Date()): Promise<BusinessTabs> {
  const currency = currencyForVenueId(venueId);
  let tabs: Tab[];
  try {
    tabs = await pubTabsStore().read(venueId, tradingNightStart(now).toISOString());
  } catch (error) {
    if (tabsNotReady(error)) return { ready: false, currency, open: [], closed: [], night: nightTotals([]) };
    throw error;
  }
  const closed = tabs.filter((tab) => tab.status === "closed").sort((a, b) => b.closedAt!.localeCompare(a.closedAt!));
  return {
    ready: true,
    currency,
    open: tabs.filter((tab) => tab.status === "open").sort((a, b) => a.openedAt.localeCompare(b.openedAt)).map(withTotal),
    closed: closed.map(withTotal),
    night: nightTotals(closed),
  };
}

/** One change to one tab, for the caller that read it at `revision`. `key` names the attempt. The answers are the store's. */
export async function changeBusinessTab(venueId: string, id: string, revision: number, key: string, change: TabChange): Promise<TabOutcome> {
  const answer = await pubTabsStore().change(venueId, id, revision, key, (tab) => changeTab(tab, change));
  // THE STOCK SEAM. `saved` with a closed tab happens once for each tab, and a retry answers `repeated`.
  // Here the stock ledger's `appendStockMoves(venueId, accountId, moves)` will take the `sale` moves for
  // `drinksSold([answer.tab])`, one for each ingredient in the pub's recipes. Not wired yet.
  return "tab" in answer ? { outcome: answer.outcome, tab: withTotal(answer.tab) } : answer;
}

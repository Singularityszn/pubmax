import "server-only";

import { readBusinessPrices } from "@/lib/businessPrices.server";
import { currencyForVenueId } from "@/lib/formatGbp";
import { changeTab, nightTotals, roundPrices, tabTotalPence, tradingNightStart, type BusinessTabs, type RoundPrice, type Tab, type TabChange } from "@/lib/pubTabs";
import { pubTabsStore, tabsNotReady } from "@/lib/pubTabsStore";

type TabWithTotal = BusinessTabs["open"][number];
type TabOutcome =
  | { outcome: "saved" | "repeated" | "conflict"; tab: TabWithTotal }
  | { outcome: "missing" | "refused" }
  /** The round names a price that is not the pub's price now. Nothing was written. */
  | { outcome: "priced"; prices: RoundPrice[] };

export const withTotal = (tab: Tab): TabWithTotal => ({ ...tab, totalPence: tabTotalPence(tab.lines) });

/** The pub's open tabs and what it sold tonight. THROWS when they cannot be read, except before migration 0345, which reads as not ready. */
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

/**
 * One change to one tab, for the caller that read it at `revision`. `key` names the attempt. The answers are the store's,
 * and `priced` is ours: THE PUB'S PRICE LIST PRICES A ROUND, at the moment it goes on. A phone can hold an older price, so
 * a round at any other price is not written at either one. The answer carries the price now, for the person to agree to.
 * THROWS when the price list cannot be read.
 */
export async function changeBusinessTab(venueId: string, id: string, revision: number, key: string, change: TabChange): Promise<TabOutcome> {
  const round = change.type === "add" ? change.lines : null;
  const listed = round && new Map((await readBusinessPrices(venueId)).drinks.map((drink) => [drink.field, Math.round(drink.price * 100)]));
  let prices: RoundPrice[] = [];
  // The price is checked when the tab takes the change, so an attempt that was saved before a price moved still answers `repeated`.
  const answer = await pubTabsStore().change(venueId, id, revision, key, (tab) => {
    prices = round && listed ? roundPrices(round, listed) : [];
    return prices.length > 0 ? tab : changeTab(tab, change);
  });
  if (answer.outcome === "refused" && prices.length > 0) return { outcome: "priced", prices };
  // THE STOCK SEAM. `saved` with a closed tab happens once for each tab, and a retry answers `repeated`.
  // Here the stock ledger's `appendStockMoves(venueId, accountId, moves)` will take the `sale` moves for
  // `drinksSold([answer.tab])`, one for each ingredient in the pub's recipes. Not wired yet.
  return "tab" in answer ? { outcome: answer.outcome, tab: withTotal(answer.tab) } : answer;
}

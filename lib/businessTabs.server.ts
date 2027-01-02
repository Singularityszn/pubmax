import "server-only";

import { readBusinessPrices } from "@/lib/businessPrices.server";
import { currencyForVenueId } from "@/lib/formatGbp";
import { log } from "@/lib/log";
import { SPIRIT_MEASURE_ML } from "@/lib/pubCosts";
import { costsNotReady, pubCostsStore } from "@/lib/pubCostsStore";
import { stockLineKey } from "@/lib/pubStock";
import { changeTab, roundPrices, tabTotalPence, tradingNightStart, type BusinessTabs, type NotInStock, type RoundPrice, type Tab, type TabChange, type TabLine } from "@/lib/pubTabs";
import type { PubWriter } from "@/lib/pubStaffStore";
import { pubStockStore, stockNotReady } from "@/lib/pubStockStore";
import { pubTabsStore, tabsNotReady } from "@/lib/pubTabsStore";
import { tabLineChanges, tabPours, type PubRecipes } from "@/lib/tabSales";

type TabWithTotal = BusinessTabs["open"][number];
type TabOutcome =
  | { outcome: "saved" | "repeated" | "conflict"; tab: TabWithTotal; /** Absent when nobody could tell, or the caller is not told. */ notInStock?: NotInStock[] }
  | { outcome: "missing" | "refused" }
  /** The round names a price that is not the pub's price now. Nothing was written. */
  | { outcome: "priced"; prices: RoundPrice[] };

export const withTotal = (tab: Tab): TabWithTotal => ({ ...tab, totalPence: tabTotalPence(tab.lines) });

/**
 * How the pub pours its drinks: the links, the ingredients and the measure, and no invoice line. Null when they cannot
 * be read, for any reason, and before the cost tables (0332) or the ingredients table (0343) exist. SERVING WINS: a
 * round is then saved and books no stock, and the pub's next count sets the figure right.
 */
async function pubRecipes(venueId: string): Promise<PubRecipes | null> {
  const pours = await pubCostsStore().pours(venueId).catch((error: unknown) => {
    if (!costsNotReady(error)) log("error", "business.tab_recipes_failed", { error: error instanceof Error ? error.message : String(error) });
    return null;
  });
  if (!pours || pours.specs === null) return null;
  return { links: pours.links, specs: pours.specs, spiritMeasureMl: pours.spiritMeasureMl ?? SPIRIT_MEASURE_ML[currencyForVenueId(venueId)] };
}

/** The pub's stock list. Null when it cannot be read, which is not a pub with no list. Before migration 0333 there is none. */
async function stockKeys(venueId: string): Promise<Set<string> | null> {
  const lines = await pubStockStore().read(venueId).catch((error: unknown) => {
    if (stockNotReady(error)) return [];
    log("error", "business.tab_stock_read_failed", { error: error instanceof Error ? error.message : String(error) });
    return null;
  });
  return lines && new Set(lines.map((line) => stockLineKey(line.name, line.pack)));
}

/** The drinks that take nothing off the stock of a pub that keeps a stock list. */
function takesNoStock(fields: readonly string[], recipes: PubRecipes, stock: ReadonlySet<string>): NotInStock[] {
  if (stock.size === 0) return [];
  return [...new Set(fields)].flatMap((field): NotInStock[] => {
    const pours = tabPours([{ field, unitPence: 0, was: 0, now: 1 }], recipes);
    if (pours.length === 0) return [{ field, why: "no_cost" }];
    return pours.some((pour) => stock.has(pour.product)) ? [] : [{ field, why: "no_line" }];
  });
}

/** Which of these drinks a round would still take off no stock. Null when it cannot be worked out. */
export async function drinksNotInStock(venueId: string, fields: readonly string[]): Promise<NotInStock[] | null> {
  const [recipes, stock] = await Promise.all([pubRecipes(venueId), stockKeys(venueId)]);
  return recipes && stock && takesNoStock(fields, recipes, stock);
}

/**
 * The pub's open tabs, and with `closedToo` the tabs it closed tonight. The bar's screen reads this on a timer and
 * shows the open tabs only, so it asks for no closed tab and none is read. THROWS when they cannot be read, except
 * before migration 0345, which reads as not ready.
 */
export async function readBusinessTabs(venueId: string, closedToo: boolean, now: Date = new Date()): Promise<BusinessTabs> {
  const currency = currencyForVenueId(venueId);
  let tabs: Tab[];
  try {
    tabs = await pubTabsStore().read(venueId, closedToo ? tradingNightStart(now).toISOString() : null);
  } catch (error) {
    if (tabsNotReady(error)) return { ready: false, currency, open: [], closed: [] };
    throw error;
  }
  const closed = tabs.filter((tab) => tab.status === "closed").sort((a, b) => b.closedAt!.localeCompare(a.closedAt!));
  return {
    ready: true,
    currency,
    open: tabs.filter((tab) => tab.status === "open").sort((a, b) => a.openedAt.localeCompare(b.openedAt)).map(withTotal),
    closed: closed.map(withTotal),
  };
}

/**
 * One change to one tab, by the member of staff `accountId`, for the caller that read it at `revision`. `key` names the
 * attempt. The answers are the store's, and `priced` is ours: THE PUB'S PRICE LIST PRICES A ROUND, at the moment it goes
 * on. A phone can hold an older price, so a round at any other price is not written at either one. The answer carries
 * the price now, for the person to agree to.
 *
 * STOCK LEAVES WITH THE ROUND. The drinks a change adds take their pour from the pub's stock by its recipes as they are
 * now, in the same write as the tab (lib/tabSales.ts). A drink that comes off puts back what its own round booked: the
 * store reads that from the stock record, never from a recipe. A fault in the stock never stops the tab change.
 * THROWS when the price list cannot be read.
 */
export async function changeBusinessTab(venueId: string, accountId: PubWriter, id: string, revision: number, key: string, change: TabChange): Promise<TabOutcome> {
  const round = change.type === "add" ? change.lines : null;
  // Only the operator can link a cost or add a stock line, so staff are not told.
  const [listed, recipes, stock] = round
    ? await Promise.all([readBusinessPrices(venueId), pubRecipes(venueId), typeof accountId === "string" ? stockKeys(venueId) : null])
    : [null, null, null];
  const pence = listed && new Map(listed.drinks.map((drink) => [drink.field, Math.round(drink.price * 100)]));
  let prices: RoundPrice[] = [];
  // The price is checked when the tab takes the change, so an attempt that was saved before a price moved still answers `repeated`.
  const answer = await pubTabsStore().change(venueId, accountId, id, revision, key, (tab) => {
    prices = round && pence ? roundPrices(round, pence) : [];
    if (prices.length > 0) return tab;
    const next = changeTab(tab, change);
    return next === tab || !recipes ? next : { ...next, specs: recipes.specs, pours: tabPours(tabLineChanges(tab.lines, next.lines), recipes) };
  });
  if (answer.outcome === "refused" && prices.length > 0) return { outcome: "priced", prices };
  if (!("tab" in answer)) return answer;
  // A repeat names them too: the first answer may never have reached the phone.
  const notInStock = round && recipes && stock && answer.outcome !== "conflict" ? takesNoStock(round.map((line) => line.field), recipes, stock) : null;
  return { outcome: answer.outcome, tab: withTotal(answer.tab), ...(notInStock ? { notInStock } : {}) };
}

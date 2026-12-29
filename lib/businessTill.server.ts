import "server-only";

import { createHash } from "node:crypto";
import { tradingDayOn, type TradingDay } from "@/lib/dayBook";
import { currencyForVenueId } from "@/lib/formatGbp";
import { costProducts, drinkRecipe, packsPoured, SPIRIT_MEASURE_ML, VAT_PERCENT } from "@/lib/pubCosts";
import { pubCostsStore, type PubCostsStore } from "@/lib/pubCostsStore";
import { stockLineKey, STOCK_TENTHS_MAX, type StockLine } from "@/lib/pubStock";
import type { PubRows } from "@/lib/pubRows.server";
import { pubStockStore } from "@/lib/pubStockStore";
import { drinksSold, type SoldDrink } from "@/lib/pubTabs";
import { pubTabsStore } from "@/lib/pubTabsStore";
import { readTill, type DrinksProfit, type TillLine, type TillPreview, type TillReport } from "@/lib/pubTill";
import { pubTillStore, type TillMove } from "@/lib/pubTillStore";
import { bookedPours } from "@/lib/tillPours.server";

type Sale = Omit<TillLine, "cost">;
type Costs = Awaited<ReturnType<PubCostsStore["read"]>>;

function pricesOn(costs: Costs, day: string) {
  return new Map(costProducts(costs.lines.filter((line) => line.invoiceDate <= day)).map((row) => [row.key, row.packCostPence]));
}

function servingCount(choices: unknown, key: string, limit: number) {
  const answer = choices && typeof choices === "object" ? (choices as Record<string, unknown>)[key] : null;
  return typeof answer === "number" && Number.isInteger(answer) && answer >= 0 && answer <= limit ? answer : null;
}

/** Missing stock can be reconciled only at the original serving size.
 * Unlinked drinks have no measure on file and use the operator's new link. */
function checkPours(
  field: string, product: string, micro: number, inferred: number, history: Map<number, number> | undefined,
  choices: unknown, questions: TillPreview["questions"],
) {
  const groups = new Map(history);
  if (micro && inferred > 0) groups.set(micro, (groups.get(micro) ?? 0) + inferred);
  const resolved = new Set<number>();
  let taken = 0, pending = false;
  for (const [size, count] of groups) {
    if (size <= 0) {
      pending = true;
      continue;
    }
    const key = createHash("sha256").update(JSON.stringify([field, product, size, count])).digest("hex");
    const choice = servingCount(choices, key, count);
    const label = groups.size > 1 || size !== micro ? ` · ${Number((size / 1e7).toPrecision(7))} pack per serving` : "";
    questions.push({ key, field, ingredient: product.replace("|", " · ") + label, quantity: count, choice });
    pending ||= choice === null;
    if (choice === count) resolved.add(size);
    taken += (choice ?? 0) * size;
  }
  return { resolved, taken, pending, missingSize: groups.has(0) };
}

function tabUsage(field: string, rounds: Awaited<ReturnType<typeof bookedPours>>["rounds"]) {
  const recorded = new Map<string, number>();
  const partial = new Map<string, number>();
  const used = new Map<string, number>();
  const unbooked: Map<string, number>[] = [];
  let bookedDrinks = 0;
  let unlinked = 0;
  for (const round of rounds) {
    if (round.field !== field) continue;
    if (!round.products.size) {
      if (!round.missing.size) unlinked += round.quantity;
      unbooked.push(round.missing);
      continue;
    }
    bookedDrinks += round.quantity;
    for (const key of round.missing.keys()) partial.set(key, (partial.get(key) ?? 0) + round.quantity);
    for (const [product, micro] of round.products) {
      recorded.set(product, (recorded.get(product) ?? 0) + round.quantity);
      used.set(product, (used.get(product) ?? 0) + micro / 1e7);
    }
  }
  return { recorded, partial, used, bookedDrinks, unbooked, unlinked };
}

// A full choice covers each round that required that pour. Two ingredients
// from one round cannot prove a second drink. An unlinked round can be
// covered only by a choice covering every unmatched serving of a current link.
function coveredRounds(
  unbooked: Map<string, number>[], resolved: Map<string, Set<number>>, measures: Map<string, number>,
) {
  return unbooked.every(missing => {
    if (missing.size) return [...missing].some(([product, size]) => resolved.get(product)?.has(size));
    return [...measures].some(([product, size]) => size > 0 && resolved.get(product)?.has(size));
  });
}

// Allocate whole pennies by largest remainder. Splitting a bottle between
// drinks must not change the cost of the day.
function allocatePennies(lines: TillLine[]) {
  const priced = lines.filter((line): line is TillLine & { cost: number } => line.cost !== null);
  const total = Math.round(priced.reduce((sum, line) => sum + line.cost, 0));
  const whole = priced.reduce((sum, line) => sum + Math.floor(line.cost), 0);
  const fraction = (value: number) => value - Math.floor(value);
  priced.sort((a, b) => fraction(b.cost) - fraction(a.cost) || a.field.localeCompare(b.field));
  priced.forEach((line, index) => { line.cost = Math.floor(line.cost) + Number(index < total - whole); });
  return priced.length === lines.length ? total : null;
}

/** Cost all drinks, but only deduct the pours that did not already pass through a tab. */
function measure(
  venue: string, day: TradingDay, sales: Sale[], costs: Costs, booked: Awaited<ReturnType<typeof bookedPours>>,
  choices?: unknown,
) {
  const prices = pricesOn(costs, day.day);
  const recipes = { links: costs.links, specs: costs.specs ?? [], spiritMeasureMl: costs.spiritMeasureMl ?? SPIRIT_MEASURE_ML[currencyForVenueId(venue)] };
  const deductions = new Map<string, number>();
  const questions: TillPreview["questions"] = [];
  let incomplete = false;
  const lines = sales.map((sale): TillLine => {
    const { field, sold } = sale;
    const recipe = drinkRecipe(field, recipes.links, recipes.specs, recipes.spiritMeasureMl);
    const shares = packsPoured(recipe);
    const complete = shares.length === (recipe.parts?.length ?? 1);
    const tillOnly = sold - sale.fromTabs;
    const { recorded, partial, used, bookedDrinks, unbooked, unlinked } = tabUsage(field, booked.rounds);
    if (!complete && sold > 0) incomplete = true;
    for (const { productKey, packs } of shares) {
      if (tillOnly) used.set(productKey, (used.get(productKey) ?? 0) + packs * tillOnly);
    }
    const unverified = booked.legacy.get(field) ?? 0;
    // Keep the original ingredient in the review even after a recipe edit.
    // Only today's recipe can supply a quantity for sales outside the tabs.
    const gaps = booked.gaps.get(field);
    const measures = new Map(shares.map(({ productKey, packs }) => [productKey, packs * 1e7]));
    for (const key of gaps?.keys() ?? []) if (!measures.has(key)) measures.set(key, 0);
    let unknown = (!complete && sold > 0) || unverified > 0;
    const resolved = new Map<string, Set<number>>();
    for (const [product, micro] of measures) {
      // A known missing pour already belongs to a round. Infer additional
      // servings only for drinks without a link or a newly added mixer.
      const added = recipe.parts ? bookedDrinks - (recorded.get(product) ?? 0) - (partial.get(product) ?? 0) : 0;
      const { resolved: sizes, taken, pending, missingSize } =
        checkPours(field, product, micro, unlinked + added, gaps?.get(product), choices, questions);
      if (missingSize) incomplete = true;
      if (pending) unknown = true;
      resolved.set(product, sizes);
      if (taken) used.set(product, (used.get(product) ?? 0) + taken / 1e7);
      const deduction = micro * tillOnly + taken;
      if (deduction) deductions.set(product, (deductions.get(product) ?? 0) + deduction);
    }
    if (!coveredRounds(unbooked, resolved, measures)) unknown = true;
    const cost = !unknown && [...used.keys()].every((product) => prices.has(product))
      ? [...used].reduce((sum, [product, packs]) => sum + prices.get(product)! * packs, 0) : null;
    return { ...sale, cost, ...(unverified ? { unverified } : {}) };
  });
  const total = (key: "gross" | "refunds" | "fromTabs") => lines.reduce((sum, line) => sum + (line[key] ?? 0), 0);
  const report: TillReport = {
    day: day.day, lines, gross: total("gross"), refunds: total("refunds"), fromTabs: total("fromTabs"),
    cost: allocatePennies(lines),
  };
  // Round once per product across all servings and drinks in the export.
  for (const [product, amount] of deductions) deductions.set(product, Math.round(amount));
  return { report, deductions, incomplete, questions };
}

function matchSales(rows: Exclude<ReturnType<typeof readTill>, string>["rows"], fields: unknown, tabs: SoldDrink[], costs: Costs): Sale[] | string {
  if (!Array.isArray(fields) || fields.length !== rows.length || new Set(fields).size !== rows.length) {
    return "Match each item to a different drink and serving.";
  }
  const matched: Sale[] = [];
  for (const [index, { sold, gross, refunds }] of rows.entries()) {
    const field = fields[index];
    if (typeof field !== "string" || (!costs.links.some((link) => link.field === field) && !costs.specs?.some((spec) => spec.field === field))) {
      return "Link each drink to a product or ingredients in Prices first.";
    }
    const tab = tabs.find((drink) => drink.field === field);
    if (tab && (tab.quantity > sold || tab.pence > gross || (tab.quantity === sold && tab.pence !== gross))) {
      return "The till totals do not cover the closed tabs. Check the drinks and the day.";
    }
    matched.push({ field, sold, gross, refunds, fromTabs: tab?.quantity ?? 0 });
  }
  return tabs.some((tab) => !fields.includes(tab.field)) ? "Include every drink from the closed tabs in this report." : matched;
}

function movements(day: TradingDay, stock: StockLine[], deductions: Map<string, number>) {
  const moves: TillMove[] = [];
  const shown: TillPreview["stock"] = [];
  for (const [product, micro] of deductions) {
    const held = stock.filter((line) => stockLineKey(line.name, line.pack) === product);
    const line = held[0];
    if (!line || held.length !== 1) return "Add each product and pack to Stock once before you bring in sales.";
    if (micro > STOCK_TENTHS_MAX * 1e6) return "This export takes more than 999 packs from one line. Check the quantities.";
    const at = line.countedAt && new Date(line.countedAt).toISOString();
    const skip = !at ? "No count yet. Count this line." : at >= day.to ? "Already counted after service."
      : at >= day.from ? "Counted during service. Count again." : null;
    shown.push({ name: line.name, pack: line.pack, packs: micro / 1e7, skip });
    if (at) moves.push({ id: line.id, product, micro, counted: at >= day.from });
  }
  return { moves, shown };
}

/** The digest binds a confirmation to its exact drinks, costs, previous tabs and resulting stock changes. */
export async function importTill(venue: string, writer: string, text: string, body: Record<string, unknown>, authors: PubRows):
  Promise<TillPreview | { needs: string } | "already_imported" | "reads_differently"> {
  const sheet = readTill(text, currencyForVenueId(venue));
  if (typeof sheet === "string") return { needs: sheet };
  const day = tradingDayOn(sheet.day)!;
  if (day.to > new Date().toISOString()) return { needs: "Bring in the whole trading day after it ends at 5am." };
  if (await pubTillStore().read(venue, day.day)) return "already_imported";
  const [tabs, costs, stock] = await Promise.all([
    pubTabsStore().between(venue, day.from, day.to), pubCostsStore().read(venue), pubStockStore().read(venue),
  ]);
  if (tabs.some((tab) => tab.status === "open" && tab.openedAt < day.to)) return { needs: "A tab from this shift is still open. Check it first." };
  const closed = tabs.filter((tab) => tab.status === "closed");
  const keys = closed.map((tab) => tab.id).sort();
  if (!await pubTillStore().tabsMatch(venue, day, keys)) return "reads_differently";
  const sales = matchSales(sheet.rows, body.fields, drinksSold(closed), costs);
  if (typeof sales === "string") return { needs: sales };
  if (!costs.specs) return { needs: "The pub’s recipes are not ready yet." };
  const booked = await bookedPours(closed);
  const { report, deductions, incomplete, questions } = measure(venue, day, sales, costs, booked, body.choices);
  if (body.confirm === true && questions.some((item) => item.choice === null)) return { needs: "Check the number of servings for each ingredient first." };
  if (incomplete) return { needs: "Check the pack and serving for each ingredient in Prices before taking stock off." };
  const stockRead = movements(day, stock, deductions);
  if (typeof stockRead === "string") return { needs: stockRead };
  const { moves, shown } = stockRead;
  const profit = await dailyFigures(venue, day, costs, stock, report, "till", moves);
  const final = { ...report, profit };
  const stamp = createHash("sha256").update(JSON.stringify({ venue, text, final, moves, shown, keys, questions })).digest("hex");
  if (body.confirm === true) {
    if (stamp !== body.stamp) return "reads_differently";
    const result = await pubTillStore().save(venue, writer, day, final, moves, keys, authors);
    if (result !== "saved") return result === "exists" ? "already_imported" : "reads_differently";
  }
  return { kind: "till", report, stamp, stock: shown, questions, saved: body.confirm === true };
}

export async function readDrinksProfit(venue: string, day: TradingDay): Promise<DrinksProfit> {
  const saved = await pubTillStore().read(venue, day.day);
  if (saved) {
    // Financials stay fixed. A late till import can still explain a count.
    const lines = await pubStockStore().read(venue);
    const current = await pubTillStore().differences(lines.map((line) => line.id), day);
    return { ...saved.profit, ...countFigures(lines, current, saved.profit.review) };
  }
  const [costs, stock, tabs] = await Promise.all([
    pubCostsStore().read(venue), pubStockStore().read(venue), pubTabsStore().between(venue, day.from, day.to),
  ]);
  const closed = tabs.filter((tab) => tab.status === "closed");
  const sales = drinksSold(closed).map((row) => ({
    field: row.field, sold: row.quantity, gross: row.pence, fromTabs: row.quantity, refunds: 0,
  }));
  const { report } = measure(venue, day, sales, costs, await bookedPours(closed));
  return dailyFigures(venue, day, costs, stock, report, "tabs", []);
}

async function dailyFigures(
  venue: string, day: TradingDay, costs: Costs, stock: StockLine[], report: TillReport,
  source: DrinksProfit["source"], reconciled: TillMove[],
): Promise<DrinksProfit> {
  const ids = stock.map((line) => line.id);
  const [moves, differences, wasteGap] = await Promise.all([
    pubStockStore().movedBetween(ids, day.from, day.to), pubTillStore().differences(ids, day), pubTillStore().wasteGap(venue, day.day),
  ]);
  // This final report has not been saved yet, so its mid-shift counts are not in the reconciliation query.
  for (const move of reconciled) {
    if (move.counted && moves.some((row) => row.kind === "count" && row.lineId === move.id)) differences.set(move.id, null);
  }
  const { gross, refunds, cost } = report;
  const prices = pricesOn(costs, day.day);
  const missing = new Set(report.lines.filter((line) => line.cost === null).map((line) => line.field));
  let known = !wasteGap;
  let lost = 0;
  for (const move of moves.filter((row) => row.kind === "waste")) {
    const line = stock.find((row) => row.id === move.lineId)!;
    const price = prices.get(stockLineKey(line.name, line.pack));
    if (price === undefined) {
      missing.add(line.name);
      known = false;
    } else lost -= price * move.tenths / 10;
  }
  // Only a final report preserves the waste of stock lines that were later removed.
  const historical = source === "tabs" && day.to <= new Date().toISOString();
  const waste = known && !historical ? Math.round(lost) : null;
  const net = Math.round((gross - refunds) * 100 / (100 + VAT_PERCENT[currencyForVenueId(venue)]));
  const grossProfit = cost === null ? null : net - cost;
  return {
    day: day.day, source, gross, refunds, net, cost, grossProfit, waste,
    afterWaste: grossProfit === null || waste === null ? null : grossProfit - waste,
    missing: [...missing],
    ...countFigures(stock, differences),
  };
}

function countFigures(stock: StockLine[], differences: Map<string, number | null>, priorReview: string[] = []) {
  const review = new Set(priorReview);
  for (const line of stock) if (differences.get(line.id) === null) review.add(line.name);
  return {
    review: [...review],
    differences: stock.flatMap(({ id, name, pack }) => {
      const tenths = differences.get(id);
      return tenths ? [{ name, pack, tenths }] : [];
    }),
  };
}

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
import { MICRO_PER_PACK, TillAmount, ZERO } from "@/lib/tillAmount.server";
import { bookedPours, type MissingPours } from "@/lib/tillPours.server";

type Sale = Omit<TillLine, "cost">;
type Costs = Awaited<ReturnType<PubCostsStore["read"]>>;

function pricesOn(costs: Costs, day: string) {
  const lines = costs.lines.filter((line) => line.invoiceDate <= day);
  const invoices = new Map(lines.map(line => [line.id, line]));
  return new Map(costProducts(lines).map(({ key, lineId }) => {
    const { costPence, quantity } = invoices.get(lineId)!;
    return [key, new TillAmount(costPence, quantity)];
  }));
}

function servingCount(choices: unknown, key: string, limit: number) {
  const answer = choices && typeof choices === "object" ? (choices as Record<string, unknown>)[key] : null;
  return typeof answer === "number" && Number.isInteger(answer) && answer >= 0 && answer <= limit ? answer : null;
}

/** Missing stock can be reconciled only at the original serving size.
 * Unlinked drinks have no measure on file and use the operator's new link. */
function checkPours(
  field: string, product: string, current: TillAmount, inferred: number, history: MissingPours | undefined,
  choices: unknown, questions: TillPreview["questions"],
) {
  const groups = new Map(history);
  if (current.positive && inferred > 0) {
    groups.set(current.key, { size: current, count: (groups.get(current.key)?.count ?? 0) + inferred });
  }
  const resolved = new Set<string>();
  let taken = ZERO, pending = false;
  for (const { size, count } of groups.values()) {
    if (!size.positive) {
      pending = true;
      continue;
    }
    const key = createHash("sha256").update(JSON.stringify([field, product, size.key, count])).digest("hex");
    const choice = servingCount(choices, key, count);
    const label = groups.size > 1 || size.key !== current.key ? ` · ${size.label} pack per serving` : "";
    questions.push({ key, field, ingredient: product.replace("|", " · ") + label, quantity: count, choice });
    pending ||= choice === null;
    if (choice === count) resolved.add(size.key);
    taken = taken.plus(size.times(choice ?? 0));
  }
  return { resolved, taken, pending, missingSize: groups.has(ZERO.key) };
}

function tabUsage(field: string, rounds: Awaited<ReturnType<typeof bookedPours>>["rounds"]) {
  const recorded = new Map<string, number>();
  const partial = new Map<string, number>();
  const used = new Map<string, TillAmount>();
  const unbooked: Map<string, string>[] = [];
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
    for (const [product, packs] of round.products) {
      recorded.set(product, (recorded.get(product) ?? 0) + round.quantity);
      used.set(product, (used.get(product) ?? ZERO).plus(packs));
    }
  }
  return { recorded, partial, used, bookedDrinks, unbooked, unlinked };
}

// A full choice covers each round that required that pour. Two ingredients
// from one round cannot prove a second drink. An unlinked round can be
// covered only by a choice covering every unmatched serving of a current link.
function coveredRounds(
  unbooked: Map<string, string>[], resolved: Map<string, Set<string>>, measures: Map<string, TillAmount>,
) {
  return unbooked.every(missing => {
    if (missing.size) return [...missing].some(([product, size]) => resolved.get(product)?.has(size));
    return [...measures].some(([product, size]) => size.positive && resolved.get(product)?.has(size.key));
  });
}

// Allocate whole pennies by largest remainder. Splitting a bottle between
// drinks must not change the cost of the day.
function allocatePennies(lines: TillLine[], priced: { line: TillLine; amount: TillAmount }[]) {
  const total = priced.reduce((sum, row) => sum.plus(row.amount), ZERO).rounded;
  const whole = priced.reduce((sum, row) => sum + row.amount.whole, 0);
  priced.sort((a, b) => b.amount.compareRemainder(a.amount) || a.line.field.localeCompare(b.line.field));
  priced.forEach(({ line, amount }, index) => { line.cost = amount.whole + Number(index < total - whole); });
  return priced.length === lines.length ? total : null;
}

/** Cost all drinks, but only deduct the pours that did not already pass through a tab. */
function measure(
  venue: string, day: TradingDay, sales: Sale[], costs: Costs, booked: Awaited<ReturnType<typeof bookedPours>>,
  choices?: unknown,
) {
  const prices = pricesOn(costs, day.day);
  const recipes = { links: costs.links, specs: costs.specs ?? [], spiritMeasureMl: costs.spiritMeasureMl ?? SPIRIT_MEASURE_ML[currencyForVenueId(venue)] };
  const removed = new Map<string, TillAmount>();
  const priced: { line: TillLine; amount: TillAmount }[] = [];
  const questions: TillPreview["questions"] = [];
  const tabFields: string[] = [];
  let incomplete = false;
  const lines = sales.map((sale): TillLine => {
    const { field, sold } = sale;
    const recipe = drinkRecipe(field, recipes.links, recipes.specs, recipes.spiritMeasureMl);
    const shares = packsPoured(recipe);
    const complete = shares.length === (recipe.parts?.length ?? 1);
    const tillOnly = sold - sale.fromTabs;
    const { recorded, partial, used, bookedDrinks, unbooked, unlinked } = tabUsage(field, booked.rounds);
    const fullyBooked = bookedDrinks === sold && !partial.size && !unbooked.length;
    if (fullyBooked && sold > 0) tabFields.push(field);
    if (!complete && !fullyBooked) incomplete = true;
    const unverified = booked.legacy.get(field) ?? 0;
    // Keep the original ingredient in the review even after a recipe edit.
    // Only today's recipe can supply a quantity for sales outside the tabs.
    const gaps = booked.gaps.get(field);
    const measures = new Map(shares.map(({ productKey, poured, capacity }) => [productKey, new TillAmount(poured, capacity)]));
    for (const key of gaps?.keys() ?? []) if (!measures.has(key)) measures.set(key, ZERO);
    let unknown = (!complete && !fullyBooked) || unverified > 0;
    const resolved = new Map<string, Set<string>>();
    for (const [product, size] of measures) {
      // A known missing pour already belongs to a round. Infer additional
      // servings only for drinks without a link or a newly added mixer.
      const added = recipe.parts ? bookedDrinks - (recorded.get(product) ?? 0) - (partial.get(product) ?? 0) : 0;
      const { resolved: sizes, taken, pending, missingSize } =
        checkPours(field, product, size, unlinked + added, gaps?.get(product), choices, questions);
      if (missingSize) incomplete = true;
      if (pending) unknown = true;
      resolved.set(product, sizes);
      const deduction = size.times(tillOnly).plus(taken);
      if (deduction.positive) {
        used.set(product, (used.get(product) ?? ZERO).plus(deduction));
        removed.set(product, (removed.get(product) ?? ZERO).plus(deduction));
      }
    }
    if (!coveredRounds(unbooked, resolved, measures)) unknown = true;
    const line = { ...sale, cost: null, ...(unverified ? { unverified } : {}) };
    if (!unknown && [...used.keys()].every(product => prices.has(product))) {
      const amount = [...used].reduce((sum, [product, packs]) => sum.plus(prices.get(product)!.times(packs)), ZERO);
      priced.push({ line, amount });
    }
    return line;
  });
  const total = (key: "gross" | "refunds" | "fromTabs") => lines.reduce((sum, line) => sum + (line[key] ?? 0), 0);
  const report: TillReport = {
    day: day.day, lines, gross: total("gross"), refunds: total("refunds"), fromTabs: total("fromTabs"),
    cost: allocatePennies(lines, priced),
  };
  // Round once per product across all servings and drinks in the export.
  const deductions = new Map<string, number>();
  for (const { products } of booked.rounds) {
    for (const [product, packs] of products) {
      const extra = removed.get(product);
      if (extra) removed.set(product, extra.plus(packs));
    }
  }
  for (const [product, amount] of removed) {
    const micro = amount.times(MICRO_PER_PACK).rounded - (booked.debited.get(product) ?? 0);
    if (micro > 0) deductions.set(product, micro);
  }
  return { report, deductions, incomplete, questions, tabFields };
}

function matchSales(rows: Exclude<ReturnType<typeof readTill>, string>["rows"], fields: unknown, tabs: SoldDrink[], costs: Costs): Sale[] | string {
  if (!Array.isArray(fields) || fields.length !== rows.length || new Set(fields).size !== rows.length) {
    return "Match each item to a different drink and serving.";
  }
  const matched: Sale[] = [];
  for (const [index, { sold, gross, refunds }] of rows.entries()) {
    const field = fields[index];
    const tab = tabs.find((drink) => drink.field === field);
    if (typeof field !== "string" || (tab?.quantity !== sold && !costs.links.some((link) => link.field === field) && !costs.specs?.some((spec) => spec.field === field))) {
      return "Link each drink to a product or ingredients in Prices first.";
    }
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
  const version = body.confirm === true ? await pubTillStore().costVersion(authors) : null;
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
  const team = { writer, venues: authors.ids, writers: [...authors.writers].sort() };
  const stamp = createHash("sha256").update(JSON.stringify({ venue, team, text, final, moves, shown, keys, questions })).digest("hex");
  if (version !== null) {
    if (stamp !== body.stamp) return "reads_differently";
    const result = await pubTillStore().save(venue, writer, day, final, moves, keys, version, authors);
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
  const { report, tabFields } = measure(venue, day, sales, costs, await bookedPours(closed));
  const profit = await dailyFigures(venue, day, costs, stock, report, "tabs", []);
  return { ...profit, tabFields };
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
  let lost = ZERO;
  for (const move of moves.filter((row) => row.kind === "waste")) {
    const line = stock.find((row) => row.id === move.lineId)!;
    const price = prices.get(stockLineKey(line.name, line.pack));
    if (price === undefined) {
      missing.add(line.name);
      known = false;
    } else lost = lost.plus(price.times(new TillAmount(Math.round(-move.tenths * 1e6), MICRO_PER_PACK)));
  }
  // Only a final report preserves the waste of stock lines that were later removed.
  const historical = source === "tabs" && day.to <= new Date().toISOString();
  const waste = known && !historical ? lost.rounded : null;
  // A refund-only day must reverse a sale even at an exact half penny.
  const balance = gross - refunds;
  const net = Math.sign(balance) * new TillAmount(Math.abs(balance) * 100, 100 + VAT_PERCENT[currencyForVenueId(venue)]).rounded;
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

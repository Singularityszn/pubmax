// BROWSER-SAFE LEAF. What a pub pays for its drinks and the profit on each one.
//
// PROPOSE THEN CONFIRM (docs/adr/0006). A read of an invoice photo writes
// nothing. `parseInvoiceReadAnswer` turns the model's answer into proposals,
// the operator corrects each one, and only `cleanCostLine` output is stored.
//
// A COST IS THE PUB'S PRIVATE FIGURE. Nothing here is read by the map, a public
// page, a public export, analytics or another pub's screen. The pub's operator
// alone can download the pub's own lines (lib/businessExport.server.ts).

import type { PriceCurrency } from "@/lib/formatGbp";
import { ingredientCostPence, packFromWords, packShare, servingCostPence, servingFromField, type Serving, type SpiritMeasureMl } from "@/lib/packMaths";
import { cleanText } from "@/lib/textClean";

/** VAT inside a selling price. An invoice cost has none. */
export const VAT_PERCENT: Record<PriceCurrency, number> = { GBP: 20, EUR: 23 };
/** The spirit single a pub pours until it says otherwise: 25 ml in the UK, 35.5 ml in Ireland. */
export const SPIRIT_MEASURE_ML: Record<PriceCurrency, SpiritMeasureMl> = { GBP: 25, EUR: 35.5 };

export const COST_LINES_MAX = 40;
const SUPPLIER_MAX = 80;
const PRODUCT_MAX = 120;
const PACK_MAX = 40;
const QUANTITY_MAX = 999;
const COST_PENCE_MAX = 5_000_000;
export const INVOICE_UNREADABLE_LINE = "We could not read that invoice. Try a sharper photo, or type the cost in.";
export const PACK_HINT = "Write the pack like 11 gal keg, 70 cl bottle or 24 x 330 ml.";

/** One confirmed invoice line. `costPence` is the net cost of the whole line. */
export type CostLine = { id: string; supplier: string; product: string; pack: string; quantity: number; costPence: number; invoiceDate: string };
export type CostLineInput = Omit<CostLine, "id">;
/** One line as the photo read it. A blank field is one the operator has to fill. */
export type InvoiceProposal = Omit<CostLineInput, "quantity"> & { id: string; quantity: number | null; unsure: boolean };
export type DrinkCostLink = { field: string; productKey: string };
/** One ingredient of a mixed drink: a product from the cost lines and the millilitres of it in one drink. */
export type SpecPart = { productKey: string; ml: number };
export type DrinkSpec = { field: string; parts: SpecPart[] };
export const SPEC_PARTS_MAX = 12;
const PART_ML_MAX = 500;
const PRODUCT_KEY_MAX = 170;

/** The same product in the same pack is one product, on any invoice. */
export function productKey(product: string, pack: string): string {
  return `${product.trim().toLowerCase().replace(/\s+/g, " ")}|${pack.trim().toLowerCase().replace(/\s+/g, " ")}`;
}

/** One invoice line: one day, one cost and one quantity of one product. The same line sent twice is one line. */
export const costLineKey = (line: CostLineInput): string => `${line.invoiceDate}|${line.costPence}|${line.quantity}|${productKey(line.product, line.pack)}`;

function wholeNumber(value: unknown, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= max ? value : null;
}

/** A real calendar day, written YYYY-MM-DD, no later than `today`. */
function invoiceDay(value: unknown, today: string): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today) return null;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value) ? value : null;
}

/** The one line a store may hold, or null when any part of it is missing or unreadable. */
export function cleanCostLine(raw: unknown, today: string): CostLineInput | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const supplier = cleanText(row.supplier, SUPPLIER_MAX);
  const product = cleanText(row.product, PRODUCT_MAX);
  const pack = cleanText(row.pack, PACK_MAX);
  const quantity = wholeNumber(row.quantity, QUANTITY_MAX);
  const costPence = wholeNumber(row.costPence, COST_PENCE_MAX);
  const invoiceDate = invoiceDay(row.invoiceDate, today);
  if (!supplier || !product || !packFromWords(pack) || quantity === null || costPence === null || invoiceDate === null) return null;
  return { supplier, product, pack, quantity, costPence, invoiceDate };
}

/** The ingredients a store may hold, or null: one to twelve, each product once, each measure 0.1 to 500 ml in tenths. */
export function cleanSpecParts(raw: unknown): SpecPart[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > SPEC_PARTS_MAX) return null;
  const parts: SpecPart[] = [];
  for (const row of raw as unknown[]) {
    const { productKey: key, ml } = (row && typeof row === "object" ? row : {}) as Record<string, unknown>;
    if (typeof key !== "string" || key.length < 3 || key.length > PRODUCT_KEY_MAX || parts.some((part) => part.productKey === key)) return null;
    if (typeof ml !== "number" || !(ml >= 0.1 && ml <= PART_ML_MAX) || Math.abs(ml * 10 - Math.round(ml * 10)) > 1e-6) return null;
    parts.push({ productKey: key, ml: Math.round(ml * 10) / 10 });
  }
  return parts;
}

/**
 * THE ONE PARSER for a model's answer. It keeps a line that names a product and
 * a net cost, and leaves blank whatever else it cannot check, so the operator
 * fills it. A malformed answer is an empty read, never an invented cost.
 */
export function parseInvoiceReadAnswer(answer: unknown, today: string): InvoiceProposal[] {
  const read = answer && typeof answer === "object" ? (answer as Record<string, unknown>) : {};
  const supplier = cleanText(read.supplier, SUPPLIER_MAX);
  const invoiceDate = invoiceDay(read.invoiceDate, today) ?? "";
  const proposals: InvoiceProposal[] = [];
  for (const raw of Array.isArray(read.lines) ? read.lines : []) {
    if (proposals.length >= COST_LINES_MAX) break;
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const product = cleanText(row.product, PRODUCT_MAX);
    const costPence = wholeNumber(row.netCostPence, COST_PENCE_MAX);
    if (!product || costPence === null) continue;
    const pack = cleanText(row.pack, PACK_MAX);
    proposals.push({
      id: `line-${proposals.length + 1}`,
      supplier,
      product,
      pack: packFromWords(pack) ? pack : "",
      quantity: wholeNumber(row.quantity, QUANTITY_MAX),
      costPence,
      invoiceDate,
      unsure: row.confidence !== "clear",
    });
  }
  return proposals;
}

/** A typed cost such as "142.50", "142,50" or "1,420.50" in whole pence, or null. A comma before one or two last digits is the decimal mark. */
export function readTypedCostPence(typed: string): number | null {
  const typedText = typed.replace(/[£€\s]/g, "");
  const text = /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(typedText) ? typedText.replace(/,/g, "") : typedText.replace(/^(\d+),(\d{1,2})$/, "$1.$2");
  return /^\d{1,5}(\.\d{1,2})?$/.test(text) ? wholeNumber(Math.round(Number(text) * 100), COST_PENCE_MAX) : null;
}

/** A product the pub buys, at its newest confirmed cost. */
export type CostProduct = {
  key: string;
  /** The newest line, which `Remove` takes away. */
  lineId: string;
  supplier: string;
  product: string;
  pack: string;
  /** Net cost of one pack. */
  packCostPence: number;
  invoiceDate: string;
  /** How much one pack went up against the invoice before, when it did. */
  rise: { percent: number; since: string } | null;
};

/** Each product once, newest invoice first. `lines` come newest first. */
export function costProducts(lines: readonly CostLine[]): CostProduct[] {
  const products = new Map<string, CostProduct>();
  const compared = new Set<string>();
  for (const line of lines) {
    const key = productKey(line.product, line.pack);
    const packCostPence = line.costPence / line.quantity;
    const held = products.get(key);
    if (!held) {
      products.set(key, { key, lineId: line.id, supplier: line.supplier, product: line.product, pack: line.pack, packCostPence, invoiceDate: line.invoiceDate, rise: null });
    } else if (!compared.has(key) && line.invoiceDate < held.invoiceDate) {
      // Only the invoice before the newest one is compared.
      compared.add(key);
      const percent = Math.round((held.packCostPence / packCostPence - 1) * 100);
      if (percent >= 1) held.rise = { percent, since: line.invoiceDate };
    }
  }
  return [...products.values()];
}

export type Margin = { costPence: number; profitPence: number; gpPercent: number };

/** UK gross profit: what is left of the selling price without VAT, after the cost without VAT. */
export function marginOf(sellingPenceIncVat: number, costPenceExVat: number, vatPercent: number): Margin {
  const sellingPenceExVat = (sellingPenceIncVat * 100) / (100 + vatPercent);
  const profitPence = sellingPenceExVat - costPenceExVat;
  return { costPence: costPenceExVat, profitPence, gpPercent: (profitPence / sellingPenceExVat) * 100 };
}

/** Why a drink shows no profit: nothing linked, a serving with no size, a pack that cannot give that serving, or an ingredient with no cost. */
export type CostGap = "no_cost" | "no_size" | "wrong_pack" | "part_gone";
export type CostedDrink = {
  field: string;
  /** The selling price with VAT, in the pub's currency. */
  price: number;
  product: CostProduct | null;
  /** The ingredients, when the pub wrote the drink down as a mix. They then set the cost. */
  parts: SpecPart[] | null;
  draught: boolean;
  margin: Margin | null;
  gap: CostGap | null;
};

export type BusinessCosts = {
  /** False until the cost tables exist. The screen then says costs are not ready. */
  ready: boolean;
  /** False until the table of ingredients exists. The screen then offers no ingredients. */
  specsReady: boolean;
  draughtLossPercent: number;
  spiritMeasureMl: SpiritMeasureMl;
  products: CostProduct[];
  drinks: CostedDrink[];
};

/** What one drink is poured from, as the pub wrote it down: its ingredients, or the serving it is sold in and the one product linked to it. */
export type DrinkRecipe = { parts: SpecPart[] } | { parts: null; serving: Serving | null; productKey: string | null };

/** The pub's recipe for one drink. Its ingredients come first. The profit and the stock record both read the drink through this. */
export function drinkRecipe(field: string, links: readonly DrinkCostLink[], specs: readonly DrinkSpec[], spiritMeasureMl: SpiritMeasureMl): DrinkRecipe {
  const spec = specs.find((row) => row.field === field);
  if (spec) return { parts: spec.parts };
  return { parts: null, serving: servingFromField(field, spiritMeasureMl), productKey: links.find((link) => link.field === field)?.productKey ?? null };
}

/**
 * The share of one pack that one drink takes out of each product's stock, with no draught loss (lib/packMaths.ts
 * `packShare`). A product is left out when its pack names no size or cannot give the pour, and a drink with no recipe
 * takes nothing.
 */
export function packsPoured(recipe: DrinkRecipe): { productKey: string; packs: number }[] {
  const poured = (key: string, pour: Serving | number) => {
    // A product key ends with its pack, as `productKey` writes it.
    const packs = packShare(key.slice(key.lastIndexOf("|") + 1), pour);
    return packs === null ? [] : [{ productKey: key, packs }];
  };
  if (recipe.parts) return recipe.parts.flatMap((part) => poured(part.productKey, part.ml));
  return recipe.serving && recipe.productKey ? poured(recipe.productKey, recipe.serving) : [];
}

/** Every drink the pub sells with its cost and profit: weakest GP first, then drinks with no cost, then servings we cannot cost. */
export function costedDrinks(
  drinks: readonly { field: string; price: number }[],
  links: readonly DrinkCostLink[],
  products: readonly CostProduct[],
  draughtLossPercent: number,
  spiritMeasureMl: SpiritMeasureMl,
  currency: PriceCurrency,
  specs: readonly DrinkSpec[] = [],
): CostedDrink[] {
  const rows = drinks.map(({ field, price }): CostedDrink => {
    const none = { field, price, product: null, parts: null, draught: false, margin: null };
    const recipe = drinkRecipe(field, links, specs, spiritMeasureMl);
    if (recipe.parts) {
      // Every ingredient is costed at its newest invoice, so the drink follows each one.
      let cost: number | null = 0;
      for (const part of recipe.parts) {
        const from = products.find((row) => row.key === part.productKey);
        const pack = from ? packFromWords(from.pack) : null;
        const one = from && pack ? ingredientCostPence(from.packCostPence, pack, part.ml, draughtLossPercent) : null;
        cost = cost === null || one === null ? null : cost + one;
      }
      const margin = cost === null ? null : marginOf(Math.round(price * 100), cost, VAT_PERCENT[currency]);
      return { ...none, parts: recipe.parts, margin, gap: margin ? null : "part_gone" };
    }
    const { serving } = recipe;
    if (!serving) return { ...none, gap: "no_size" };
    const product = products.find((row) => row.key === recipe.productKey);
    const pack = product ? packFromWords(product.pack) : null;
    if (!product || !pack) return { ...none, gap: "no_cost" };
    const cost = servingCostPence(product.packCostPence, pack, serving, draughtLossPercent);
    const margin = cost === null ? null : marginOf(Math.round(price * 100), cost, VAT_PERCENT[currency]);
    return { field, price, product, parts: null, draught: pack.draught, margin, gap: margin ? null : "wrong_pack" };
  });
  const weakness = (row: CostedDrink) => row.margin?.gpPercent ?? (row.gap === "no_size" ? 1001 : 1000);
  return rows.sort((a, b) => weakness(a) - weakness(b));
}

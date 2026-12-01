import { parse, serialize, type DefaultTreeAdapterTypes as Html } from "parse5";

import { UK_PRICE_BUNDLE_DRINK_LABEL_MAX } from "@/lib/bundleDrinkFields";
import { isComparablePintServing, isPintServingField } from "@/lib/comparablePint.mjs";
import { isPublicHttpUrl } from "@/lib/harvest/sourcePolicy";
import {
  categoryFor,
  cleanListedDrinkName,
  fractionalBeerServing,
  hasFoodWords,
  printedPriceItem,
  readPrintedPriceLayout,
  type PrintedPriceEvidence,
  type UkPriceSourceFormat,
} from "@/lib/harvest/ukPriceCrawl";
import { readVenueFoodPrices } from "@/lib/harvest/ukFoodCrawl";
import { PINT_PRICE_BAND_GBP } from "@/lib/priceRowEligibility.mjs";

export type PriceChannel = "in-pub" | "public-ordering" | "delivery" | "unknown";

export type LondonPriceObservation = {
  venueId: string;
  item: string;
  kind: "food" | "drink";
  category: string;
  pricePence: number;
  currency: "GBP";
  serving: string | null;
  channel: PriceChannel;
  offer: { terms: string | null; times: string | null } | null;
  observedAt: string | null;
  checkedAt: string;
} & (
  | { provenance: "first-party" | "third-party-reported"; sourceUrl: string }
  | { provenance: "untraceable-legacy"; sourceUrl: null }
);

type MenuContext = Pick<LondonPriceObservation, "venueId" | "channel" | "checkedAt"> & {
  sourceUrl: string;
  observedAt?: string | null;
};

type MenuItem = Pick<LondonPriceObservation, "item" | "kind" | "category" | "pricePence" | "serving" | "offer">;

const OFFER_TIMES = /(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*(?:\s*[-–]\s*(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*)?\s+)?\b\d{1,2}:\d{2}(?:\s*[ap]m)?\s*[-–]\s*\d{1,2}:\d{2}(?:\s*[ap]m)?/gi;
const INLINE_SERVINGS = /^(.+?)\s+(half(?: pint)?|pint)\s+£\s*(\d{1,2}(?:\.\d{1,2})?)\s*[|/]\s*(half(?: pint)?|pint)\s+£\s*(\d{1,2}(?:\.\d{1,2})?)$/i;
const FOOD_ITEM_NAME = /\b(?:rarebit|scotch eggs?)\b/i;
const PROMOTION_PAGE = /(?:^|\/)(happy-hour|offers?|deals?|beer-festivals?)(?:\/|$)/i;

function observation(context: MenuContext, item: MenuItem): LondonPriceObservation {
  return { ...context, ...item, currency: "GBP", provenance: "first-party", observedAt: context.observedAt ?? null };
}

function statedServing(text: string, beer = true): string | null {
  const measure = beer ? fractionalBeerServing(text.replace(/\bhalf[- ]price\b|½[- ]price/gi, "")) : null;
  if (measure === "half" || /\bhalf(?:\s+pint)?\s*$/i.test(text)) return "half pint";
  if (measure) return measure;
  const packaged = /\b(?:bottle|can)\b/i.exec(text);
  if (packaged) return packaged[0].toLowerCase();
  const volume = /\b\d{2,4}\s*ml\b/i.exec(text);
  if (volume) return volume[0].replace(/\s/g, "").toLowerCase();
  return /\bpints?\b/i.test(text) ? "pint" : null;
}

function element(node: Html.Node): node is Html.Element {
  return "tagName" in node;
}

function elementsWithin(node: Html.ParentNode, tag: string): Html.Element[] {
  return node.childNodes.flatMap((child) =>
    element(child) ? child.tagName === tag ? [child] : elementsWithin(child, tag) : [],
  );
}

function cellText(node: Html.Node): string {
  if ("value" in node) return node.value;
  return "childNodes" in node ? node.childNodes.map(cellText).join(" ").replace(/\s+/g, " ").trim() : "";
}

function pricedServingTables(source: string): { source: string; items: MenuItem[] } {
  const document = parse(source);
  const items: MenuItem[] = [];
  for (const table of elementsWithin(document, "table")) {
    const rows = elementsWithin(table, "tr");
    const headers = rows[0]?.childNodes.filter(element) ?? [];
    const sizes = headers.map((cell) => /^(?:half(?: pint)?|pint)$/i.test(cellText(cell)) ? statedServing(cellText(cell)) : null);
    if (headers.length !== 3 || sizes[0] !== null || !sizes.includes("half pint") || !sizes.includes("pint")) continue;
    const tableItems = rows.slice(1).flatMap((row) => {
      const cells = row.childNodes.filter(element).map(cellText);
      const item = cells[0]?.trim();
      if (!item || hasFoodWords(item) || FOOD_ITEM_NAME.test(item) || cells.length !== sizes.length) return [];
      return sizes.flatMap((serving, index): MenuItem[] => {
        const amount = /^£\s*(\d{1,2}(?:\.\d{1,2})?)$/.exec(cells[index] ?? "");
        if (!serving || !amount || Number(amount[1]) <= 0) return [];
        return [{
          item, kind: "drink", category: "beer", pricePence: Math.round(Number(amount[1]) * 100),
          serving, offer: null,
        }];
      });
    });
    if (tableItems.length && table.parentNode) {
      const siblings = table.parentNode.childNodes;
      siblings.splice(siblings.indexOf(table), 1);
      items.push(...tableItems);
    }
  }
  return { source: items.length ? serialize(document) : source, items };
}

function offerFromEvidence(text: string, evidence: PrintedPriceEvidence): MenuItem["offer"] {
  if (evidence.admission.kind !== "refused" || evidence.admission.drop !== "offer-not-a-menu-price") return null;
  const { raw, line, scopedOffer } = evidence;
  const printedLine = text.slice(line.start, line.end);
  const heading = scopedOffer ? text.slice(scopedOffer.start, scopedOffer.end).trim() : null;
  const schedule = heading && /happy hour/i.test(heading)
    ? /\bhappy hour runs\s*:\s*([^\n]+)/i.exec(text.slice(Math.max(0, line.start - 240), line.start))?.[1]
    : undefined;
  const times = [...(schedule ?? printedLine).matchAll(OFFER_TIMES)].map((match) => match[0]).join("; ");
  const terms = heading ?? printedLine.replace(raw.verbatim, "").trim();
  return { terms: terms || null, times: times || null };
}

function inlineServings(text: string, offer: MenuItem["offer"]): MenuItem[] | null {
  const match = INLINE_SERVINGS.exec(text.trim());
  if (!match) return null;
  const [, item, firstSize, firstPrice, secondSize, secondPrice] = match;
  if (!item || !firstSize || !secondSize) return [];
  const serving1 = statedServing(firstSize);
  const serving2 = statedServing(secondSize);
  if (serving1 === serving2 || hasFoodWords(item) || FOOD_ITEM_NAME.test(item)) return [];
  return [[serving1, Number(firstPrice)], [serving2, Number(secondPrice)]].flatMap(([serving, price]) =>
    typeof price === "number" && price > 0 && typeof serving === "string"
      ? [{ item, kind: "drink", category: "beer", pricePence: Math.round(price * 100), serving, offer }]
      : [],
  );
}

export function readLondonPricePage(
  source: string,
  format: UkPriceSourceFormat,
  context: MenuContext,
  judgedCategory?: (evidence: PrintedPriceEvidence) => string | undefined,
): LondonPriceObservation[] {
  if (!isPublicHttpUrl(context.sourceUrl)) throw new Error("Menu observations require a public source URL.");
  const promotion = PROMOTION_PAGE.exec(new URL(context.sourceUrl).pathname)?.[1];
  const pageOffer = promotion ? { terms: promotion.replaceAll("-", " "), times: null } : null;
  const tables = format === "html" ? pricedServingTables(source) : { source, items: [] };
  const food = readVenueFoodPrices(tables.source, format).kept.map((dish): MenuItem => ({
    item: dish.itemName, kind: "food", category: dish.category, pricePence: Math.round(dish.priceGbp * 100),
    serving: null, offer: null,
  }));
  const { page, layout } = readPrintedPriceLayout(tables.source, format);
  const foodOffsets = new Set(layout.lines.filter((line) => line.menuSection === "food").flatMap((line) => line.priceOffsets));
  const handledLines = new Set<number>();

  const drinks = [...layout.prices.values()].flatMap((evidence): MenuItem[] => {
    const { raw, printedLabel, admission, pair, qualifier } = evidence;
    const pricePence = Math.round(raw.priceGbp * 100);
    const statedOffer = offerFromEvidence(page.text, evidence);
    const offer = statedOffer ?? pageOffer;
    const text = printedPriceItem(page.text, evidence).text;
    if (!printedLabel || pricePence <= 0) return [];
    if (foodOffsets.has(raw.at) || hasFoodWords(text) || FOOD_ITEM_NAME.test(printedLabel)) {
      if (offer || !FOOD_ITEM_NAME.test(printedLabel) || food.some((dish) => dish.pricePence === pricePence && dish.item === printedLabel)) return [];
      return [{ kind: "food", category: "other", item: printedLabel, pricePence, serving: null, offer: null }];
    }
    const inline = inlineServings(page.text.slice(evidence.line.start, evidence.line.end), offer);
    if (inline) {
      if (handledLines.has(evidence.line.start)) return [];
      handledLines.add(evidence.line.start);
      return inline;
    }
    const item = cleanListedDrinkName((pair?.label ?? printedLabel).replace(/\s+for$/i, ""));
    if (!item || item.length > UK_PRICE_BUNDLE_DRINK_LABEL_MAX || /^(?:single|double|half|pint|glass|bottle|can)$/i.test(item) ||
        (admission.kind === "refused" && !statedOffer)) return [];
    const category = ("category" in admission ? admission.category?.category : undefined)
      ?? categoryFor(printedLabel)
      ?? judgedCategory?.(evidence);
    if (!category) return [];
    const serving = pair?.size ?? statedServing(`${printedLabel.replace(/\s+for$/i, "")} ${evidence.tail}`, category === "beer") ??
      (!offer && category === "beer" && qualifier ? statedServing(page.text.slice(qualifier.start, qualifier.end)) : null);
    return [{ item, kind: "drink", category, pricePence, serving, offer }];
  });

  return deduplicatePriceObservations([...tables.items, ...food, ...drinks].map((item) =>
    observation(context, pageOffer && !item.offer ? { ...item, offer: pageOffer } : item),
  ));
}

export function cheapestComparablePint(rows: readonly LondonPriceObservation[]): LondonPriceObservation | null {
  let cheapest: LondonPriceObservation | null = null;
  for (const row of rows) {
    if (row.provenance !== "first-party" || row.channel !== "in-pub" || row.kind !== "drink" ||
        row.category !== "beer" || row.offer || !isPintServingField(row.serving) ||
        !Number.isSafeInteger(row.pricePence) || row.pricePence < PINT_PRICE_BAND_GBP.minGbp * 100 ||
        row.pricePence > PINT_PRICE_BAND_GBP.maxGbp * 100 ||
        !isComparablePintServing({ cheapestPint: row.item })) continue;
    if (!cheapest || row.pricePence < cheapest.pricePence) cheapest = row;
  }
  return cheapest;
}

export function priceObservationKey(row: LondonPriceObservation): string {
  return JSON.stringify([
    row.venueId, row.item.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " "), row.kind, row.category,
    row.pricePence, row.currency, row.serving, row.channel, row.offer?.terms ?? null, row.offer?.times ?? null,
    row.provenance === "untraceable-legacy" ? row.provenance : null,
  ]);
}

export function deduplicatePriceObservations(rows: readonly LondonPriceObservation[]): LondonPriceObservation[] {
  const unique = new Map<string, LondonPriceObservation>();
  for (const row of rows) {
    const key = priceObservationKey(row);
    const existing = unique.get(key);
    if (!existing || (existing.provenance === "third-party-reported" && row.provenance === "first-party")) {
      unique.set(key, row);
    }
  }
  return [...unique.values()];
}

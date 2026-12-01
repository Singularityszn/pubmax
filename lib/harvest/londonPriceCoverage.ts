import { parse, parseFragment, serialize, type DefaultTreeAdapterTypes as Html } from "parse5";

import { UK_PRICE_BUNDLE_DRINK_LABEL_MAX } from "@/lib/bundleDrinkFields";
import { isComparablePintServing, isPintServingField } from "@/lib/comparablePint.mjs";
import { isPublicHttpUrl } from "@/lib/harvest/sourcePolicy";
import {
  categoryFor,
  cleanListedDrinkName,
  explicitHeadingOffer,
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
  standardMenu: boolean;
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
const TIME_LIKE = /\b\d{1,2}(?::\d{2}(?:\s*[ap]m)?|\s*[ap]m)\b|\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\s*[-–]\s*(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\b/i;
const PLAIN_MENU_HEADING = /^(?:(?:standard )?drinks?|draughts?(?: beers?)?|beers?|ciders?|on tap|menu|in[- ]pub(?: menu)?|food|item|half(?: pint)?|pint|lagers?|ales?|ipa|stouts?|porters?)$/i;
const INLINE_SERVINGS = /^(.+?)\s+(half(?: pint)?|pint)\s+£\s*(\d{1,2}(?:\.\d{1,2})?)\s*[|/]\s*(half(?: pint)?|pint)\s+£\s*(\d{1,2}(?:\.\d{1,2})?)$/i;
const FOOD_ITEM_NAME = /\b(?:rarebit|scotch eggs?)\b/i;
const PROMOTION_PAGE = /(?:^|\/)(happy-hour|offers?|deals?|beer-festivals?)(?:\/|$)/i;

function observation(context: MenuContext, item: MenuItem, standardMenu: boolean): LondonPriceObservation {
  return { ...context, ...item, standardMenu, currency: "GBP", provenance: "first-party", observedAt: context.observedAt ?? null };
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

function hasPromotionTerms(text: string): boolean {
  return Boolean(explicitHeadingOffer(text) || TIME_LIKE.test(text) || /\bmembers?(?:hip)?\b/i.test(text));
}

function plainMenuContext(headings: readonly string[], ownedText: string, item: string): boolean {
  const normalize = (text: string) => text.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
  const name = normalize(item);
  const plainHeading = (line: string) => !line || PLAIN_MENU_HEADING.test(line) || line === name;
  if (!headings.flatMap((heading) => heading.split("\n")).every((line) => plainHeading(normalize(line)))) return false;
  return ownedText.split("\n").every((line) => {
    const normalized = normalize(line);
    if (!normalized.includes("£")) return plainHeading(normalized);
    const text = normalized.replace(name, "")
      .replace(/£\s*\d{1,2}(?:\.\d{1,2})?/g, "")
      .replace(/\b(?:half(?: pint)?|pints?)\b/g, "").replace(/[|/]/g, "");
    return plainHeading(normalize(text));
  });
}

function inlineServingTables(source: string): string {
  const document = parse(source);
  for (const table of elementsWithin(document, "table")) {
    const rows = elementsWithin(table, "tr");
    const headerIndex = rows.findIndex((row) => {
      const labels = row.childNodes.filter(element).map(cellText);
      return labels.length === 3 && labels.some((label) => /^(?:half(?: pint)?)$/i.test(label)) &&
        labels.some((label) => /^pint$/i.test(label));
    });
    const headers = rows[headerIndex]?.childNodes.filter(element) ?? [];
    const sizes = headers.map((cell) => /^(?:half(?: pint)?|pint)$/i.test(cellText(cell)) ? statedServing(cellText(cell)) : null);
    const lines = headerIndex < 0 || sizes[0] !== null ? [] : rows.slice(headerIndex + 1).map((row) => {
      const cells = row.childNodes.filter(element).map(cellText);
      const item = cells[0]?.trim();
      if (!item || cells.length !== sizes.length ||
          !cells.slice(1).every((cell) => /^£\s*\d{1,2}(?:\.\d{1,2})?$/.test(cell))) return null;
      return `${item} ${sizes[1]} ${cells[1]} | ${sizes[2]} ${cells[2]}`;
    });
    if (!table.parentNode) continue;
    const firstDataRow = rows.findIndex((row) => row.childNodes.some((cell) => element(cell) && cell.tagName === "td"));
    const leadingHeaders = rows.slice(0, headerIndex >= 0 ? headerIndex + 1 : firstDataRow < 0 ? rows.length : firstDataRow);
    const context = [
      ...elementsWithin(table, "caption").map(cellText),
      ...leadingHeaders.flatMap((row) => row.childNodes.filter(element).map(cellText)),
    ].filter(Boolean).join("\n");
    const converted = lines.length > 0 && lines.every((line) => line !== null);
    if (!converted && !context) continue;
    const parent = table.parentNode;
    const wrapper = parseFragment("<div></div>").childNodes[0] as Html.Element;
    const appendText = (tag: string, value: string) => {
      const node = parseFragment(`<${tag}></${tag}>`).childNodes[0] as Html.Element;
      for (const [index, line] of value.split("\n").entries()) {
        if (index > 0) {
          const br = parseFragment("<br>").childNodes[0] as Html.Element;
          br.parentNode = node;
          node.childNodes.push(br);
        }
        node.childNodes.push({ nodeName: "#text", value: line, parentNode: node });
      }
      node.parentNode = wrapper;
      wrapper.childNodes.push(node);
    };
    if (context) appendText("h6", context);
    if (converted) {
      for (const line of lines) if (line !== null) appendText("p", line);
    } else {
      wrapper.childNodes.push(table);
    }
    wrapper.parentNode = parent;
    parent.childNodes.splice(parent.childNodes.indexOf(table), 1, wrapper);
    if (!converted) table.parentNode = wrapper;
  }
  return serialize(document);
}

function channelFromEvidence(evidence: string): PriceChannel | undefined {
  const channels: PriceChannel[] = [];
  if (/\bdelivery\b/i.test(evidence)) channels.push("delivery");
  if (/\b(?:online[- ]ordering|online[- ]order|order[- ]online|public[- ]ordering|takeaway|take[- ]away)\b/i.test(evidence)) channels.push("public-ordering");
  if (/\b(?:in[- ]pub|eat[- ]in|dine[- ]in|walk[- ]in)\b/i.test(evidence)) channels.push("in-pub");
  return channels.length > 1 ? "unknown" : channels[0];
}

export function londonPriceChannel(source: string, format: UkPriceSourceFormat, sourceUrl: string): PriceChannel {
  const url = new URL(sourceUrl);
  const query = [...url.searchParams].filter(([key]) => /^(?:channel|service|fulfilment|fulfillment|menu|type)$/i.test(key))
    .map(([, value]) => value).join(" ");
  const document = format === "html" ? parse(source) : null;
  const headings = document
    ? ["title", "h1", "h2", "h3", "h4", "h5", "h6"].flatMap((tag) => elementsWithin(document, tag).map(cellText)).join("\n")
    : source.split(/\r?\n/).filter((line) => !line.includes("£")).join("\n");
  const evidence = `${url.pathname} ${query}\n${headings}`;
  return channelFromEvidence(evidence) ?? "unknown";
}

type MenuPage = ReturnType<typeof readPrintedPriceLayout>["page"];

function contextsByLine({ page, layout }: ReturnType<typeof readPrintedPriceLayout>, format: UkPriceSourceFormat, fallback: PriceChannel) {
  const scopes: Array<{ depth: number; level: number; text: string }> = [];
  const channels: Array<{ depth: number; channel: PriceChannel; text: string }> = [];
  const contexts = new Map<number, { channel: PriceChannel; headings: string[] }>();
  const pricedLines = new Set([...layout.prices.values()].map((evidence) => evidence.line.start));
  const precedingText: string[] = [];
  const ends = new Set([page.text.length, ...page.containerBreaks.keys()].filter((end) => end >= 0));
  for (const match of page.text.matchAll(/\n/g)) ends.add(match.index);
  let depth = 0;
  let start = 0;
  const trim = (nextDepth: number, level = Infinity) => {
    let previous = scopes.at(-1);
    while (previous && (previous.depth > nextDepth || (previous.depth === nextDepth && previous.level >= level))) {
      scopes.pop();
      previous = scopes.at(-1);
    }
  };
  for (const end of [...ends].sort((a, b) => a - b)) {
    const container = page.containerBreaks.get(start - 1);
    if (container) {
      trim(container.sharedDepth);
      while (channels.length && channels.at(-1)!.depth > container.sharedDepth) channels.pop();
      depth = container.nextDepth;
    }
    const text = page.text.slice(start, end);
    if (page.structuralBreaks.has(start - 1)) precedingText.length = 0;
    if (format === "text" && !pricedLines.has(start)) precedingText.push(text);
    const headingLevel = page.headings.get(start);
    let headingEnd = end;
    while (headingLevel !== undefined && page.inlineBreaks.has(headingEnd)) {
      const next = page.text.indexOf("\n", headingEnd + 1);
      headingEnd = next < 0 ? page.text.length : next;
    }
    const headingText = page.text.slice(start, headingEnd);
    const channel = !headingText.includes("£") && (headingLevel !== undefined || format === "text")
      ? channelFromEvidence(headingText) : undefined;
    if (channel !== undefined) {
      while (channels.length && channels.at(-1)!.depth >= depth) channels.pop();
      channels.push({ depth, channel, text: headingText });
    }
    if (headingLevel !== undefined) {
      trim(depth, headingLevel);
      scopes.push({ depth, level: headingLevel, text: headingText });
    }
    contexts.set(start, {
      channel: channels.at(-1)?.channel ?? fallback,
      headings: [...channels.map((scope) => scope.text), ...scopes.map((scope) => scope.text), ...precedingText],
    });
    if (pricedLines.has(start)) precedingText.length = 0;
    start = end + 1;
  }
  return contexts;
}

function offerFromEvidence(
  page: MenuPage, evidence: PrintedPriceEvidence, headings: readonly string[], ownedBlock: PrintedPriceEvidence["line"],
): MenuItem["offer"] {
  const { text } = page;
  const { line, scopedOffer } = evidence;
  const ownedText = text.slice(ownedBlock.start, ownedBlock.end);
  let heading: string | null = null;
  if (scopedOffer) {
    let start = text.lastIndexOf("\n", scopedOffer.start - 1) + 1;
    let end = text.indexOf("\n", scopedOffer.end);
    if (end < 0) end = text.length;
    while (page.inlineBreaks.has(start - 1)) start = text.lastIndexOf("\n", start - 2) + 1;
    while (page.inlineBreaks.has(end)) {
      const next = text.indexOf("\n", end + 1);
      end = next < 0 ? text.length : next;
    }
    heading = text.slice(start, end).trim();
  }
  const schedule = heading && /happy hour/i.test(heading)
    ? /\bhappy hour runs\s*:\s*([^\n]+)/i.exec(text.slice(Math.max(0, line.start - 240), line.start))?.[1]
    : undefined;
  const terms = [...new Set([...headings, heading, schedule, ownedText].filter((part): part is string => Boolean(part)))].join("\n");
  if (!(evidence.admission.kind === "refused" && evidence.admission.drop === "offer-not-a-menu-price") &&
      !hasPromotionTerms(terms)) return null;
  const times = [...new Set([...terms.matchAll(OFFER_TIMES)].map((match) => match[0]))].join("; ");
  return { terms: terms || null, times: times || null };
}

function inlineServings(text: string, offer: MenuItem["offer"], category: string): MenuItem[] | null {
  const match = INLINE_SERVINGS.exec(text.trim());
  if (!match) return null;
  const [, item, firstSize, firstPrice, secondSize, secondPrice] = match;
  if (!item || !firstSize || !secondSize) return [];
  const serving1 = statedServing(firstSize);
  const serving2 = statedServing(secondSize);
  if (serving1 === serving2 || item.length > UK_PRICE_BUNDLE_DRINK_LABEL_MAX || hasFoodWords(item) || FOOD_ITEM_NAME.test(item)) return [];
  return [[serving1, Number(firstPrice)], [serving2, Number(secondPrice)]].flatMap(([serving, price]) =>
    typeof price === "number" && price > 0 && typeof serving === "string"
      ? [{ item, kind: "drink", category, pricePence: Math.round(price * 100), serving, offer }]
      : [],
  );
}

function ordinaryDrinkItem(
  page: MenuPage,
  evidence: PrintedPriceEvidence,
  category: string,
  pricePence: number,
  offer: MenuItem["offer"],
  statedOffer: MenuItem["offer"],
): MenuItem | null {
  const { pair, printedLabel, admission, qualifier } = evidence;
  const item = cleanListedDrinkName((pair?.label ?? printedLabel).replace(/\s+for$/i, ""));
  if (!item || item.length > UK_PRICE_BUNDLE_DRINK_LABEL_MAX || /^(?:single|double|half|pint|glass|bottle|can)$/i.test(item) ||
      (admission.kind === "refused" && !statedOffer)) return null;
  const serving = pair?.size ?? statedServing(`${printedLabel.replace(/\s+for$/i, "")} ${evidence.tail}`, category === "beer") ??
    (!offer && category === "beer" && qualifier ? statedServing(page.text.slice(qualifier.start, qualifier.end)) : null);
  return { item, kind: "drink", category, pricePence, serving, offer };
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
  const menuSource = format === "html" ? inlineServingTables(source) : source;
  const food = readVenueFoodPrices(menuSource, format).kept;
  const { page, layout } = readPrintedPriceLayout(menuSource, format);
  const contexts = contextsByLine({ page, layout }, format, context.channel);
  const ownedBlocks = new Map<number, PrintedPriceEvidence["line"]>();
  for (const evidence of layout.prices.values()) {
    const previous = ownedBlocks.get(evidence.line.start) ?? evidence.line;
    let start = Math.min(previous.start, evidence.name.start, evidence.leadingDescription?.start ?? evidence.line.start);
    let end = Math.max(previous.end, evidence.description.end);
    if (format === "html") {
      for (const block of page.servingBlocks) {
        if (block.start <= evidence.raw.at && evidence.raw.at < block.end) {
          start = Math.min(start, block.start);
          end = Math.max(end, block.end);
        }
      }
      while (page.inlineBreaks.has(start - 1)) start = page.text.lastIndexOf("\n", start - 2) + 1;
      while (page.inlineBreaks.has(end)) {
        const next = page.text.indexOf("\n", end + 1);
        end = next < 0 ? page.text.length : next;
      }
    }
    ownedBlocks.set(evidence.line.start, {
      start, end,
    });
  }
  const foodOffsets = new Set(layout.lines.filter((line) => line.menuSection === "food").flatMap((line) => line.priceOffsets));
  const handledLines = new Set<number>();

  const rows = [...layout.prices.values()].flatMap((evidence): LondonPriceObservation[] => {
    const scoped = contexts.get(evidence.line.start);
    const ownedBlock = ownedBlocks.get(evidence.line.start) ?? evidence.line;
    const ownedText = page.text.slice(ownedBlock.start, ownedBlock.end);
    const emit = (items: MenuItem[]) => items.map((item) => observation({
      ...context, channel: channelFromEvidence(ownedText) ?? scoped?.channel ?? context.channel,
    }, item, !item.offer && plainMenuContext(scoped?.headings ?? [], ownedText, item.item)));
    const { raw, printedLabel, admission, pair } = evidence;
    const pricePence = Math.round(raw.priceGbp * 100);
    const statedOffer = offerFromEvidence(page, evidence, scoped?.headings ?? [], ownedBlock);
    const offer = statedOffer ?? pageOffer;
    const text = printedPriceItem(page.text, evidence).text;
    if (!printedLabel || pricePence <= 0) return [];
    const dish = food.find((candidate) => Math.round(candidate.priceGbp * 100) === pricePence && text.includes(candidate.itemName));
    if (dish && (hasFoodWords(dish.quote) || FOOD_ITEM_NAME.test(dish.itemName))) {
      return emit([{ kind: "food", category: dish.category, item: dish.itemName, pricePence, serving: null, offer }]);
    }
    if (foodOffsets.has(raw.at) || hasFoodWords(offer ? printedLabel : text) || FOOD_ITEM_NAME.test(printedLabel)) {
      if (!FOOD_ITEM_NAME.test(printedLabel)) return [];
      return emit([{ kind: "food", category: "other", item: printedLabel, pricePence, serving: null, offer }]);
    }
    const category = categoryFor(pair?.label ?? printedLabel)
      ?? ("category" in admission && admission.category?.source !== "pint" ? admission.category?.category : undefined)
      ?? judgedCategory?.(evidence);
    if (!category) return [];
    const inline = inlineServings(page.text.slice(evidence.line.start, evidence.line.end), offer, category);
    if (inline) {
      if (handledLines.has(evidence.line.start)) return [];
      handledLines.add(evidence.line.start);
      return emit(inline);
    }
    const item = ordinaryDrinkItem(page, evidence, category, pricePence, offer, statedOffer);
    return item ? emit([item]) : [];
  });

  return deduplicatePriceObservations(rows);
}

export function cheapestComparablePint(rows: readonly LondonPriceObservation[]): LondonPriceObservation | null {
  let cheapest: LondonPriceObservation | null = null;
  for (const row of rows) {
    if (row.provenance !== "first-party" || row.channel !== "in-pub" || row.standardMenu !== true || row.kind !== "drink" ||
        row.category !== "beer" || row.offer || !isPintServingField(row.serving) ||
        !Number.isSafeInteger(row.pricePence) || row.pricePence < PINT_PRICE_BAND_GBP.minGbp * 100 ||
        row.pricePence > PINT_PRICE_BAND_GBP.maxGbp * 100 ||
        !isComparablePintServing({ cheapestPint: row.item })) continue;
    if (!cheapest || row.pricePence < cheapest.pricePence) cheapest = row;
  }
  return cheapest;
}

function priceObservationKey(row: LondonPriceObservation): string {
  return JSON.stringify([
    row.venueId, row.item.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " "), row.kind, row.category,
    row.pricePence, row.currency, row.serving, row.channel, row.offer?.terms ?? null, row.offer?.times ?? null,
    row.provenance === "untraceable-legacy" ? row.provenance : null,
  ]);
}

export function deduplicatePriceObservations(rows: readonly LondonPriceObservation[]): LondonPriceObservation[] {
  const unique = new Map<string | number, LondonPriceObservation>();
  for (const [index, row] of rows.entries()) {
    const key = row.channel === "unknown" || (row.channel === "in-pub" && !row.standardMenu && !row.offer)
      ? index : priceObservationKey(row);
    const existing = unique.get(key);
    if (!existing || (existing.provenance === "third-party-reported" && row.provenance === "first-party")) {
      unique.set(key, row);
    }
  }
  return [...unique.values()];
}

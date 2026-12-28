// What one PubWatch UK venue page states that PubMaxx may take: a drink's
// price, the drink, the measure, the day PubWatch dated the price and the page.
//
// The registry row `pubwatch-uk` (lib/harvest/sourceRegistry.ts) is the
// permission and names the exception. This module is the reading rule: a price
// is taken only when its own row carries a dated PubWatch stamp. The day the
// page was read never dates a price. Food rows, offers and specials are left out.

import { parseFragment, type DefaultTreeAdapterTypes as Html } from "parse5";

import { pubWatchPageAdditions } from "@/lib/harvest/listingPackRows";
import { isMenuOnlyWineServing } from "@/lib/bundleDrinkFields";
import { type BranchIdentity, CATEGORY_PRICE_BANDS, GLASS_ML, pubNameSlug } from "@/lib/harvest/ukPriceCrawl";
import { normalizeSiteHarvestLedgerRow } from "@/lib/siteHarvestLedgerCore";

export const PUBWATCH_SOURCE_ID = "pubwatch-uk";
export const PUBWATCH_PUBLISHER = "PubWatch UK";

/** A venue page path: `/<region>/venue/<town>--<pub>--<ref>`. The trailing OSM reference names the pub. */
const VENUE_PATH = /^\/([a-z-]+)\/venue\/[a-z0-9-]+--([nwr]\d+)$/;

/** Each committed PubWatch price pack and the site regions it reads. */
export const PUBWATCH_PACKS = {
  london: { regions: ["london"], file: "data/uk_prices/pubwatch.json" },
  "south-east": { regions: ["south-east"], file: "data/uk_prices/pubwatch_south_east.json" },
  "south-west": { regions: ["south-west"], file: "data/uk_prices/pubwatch_south_west.json" },
  "east-of-england": { regions: ["east-of-england"], file: "data/uk_prices/pubwatch_east_of_england.json" },
  wales: { regions: ["wales"], file: "data/uk_prices/pubwatch_wales.json" },
  "northern-ireland": { regions: ["northern-ireland"], file: "data/uk_prices/pubwatch_northern_ireland.json" },
  // Keep the historical Scotland file name stable for existing caches.
  "south-scotland-wales": {
    regions: ["scotland"],
    file: "data/uk_prices/pubwatch_south_scotland_wales.json",
  },
  "north-midlands": {
    regions: ["north-west", "north-east", "yorkshire", "west-midlands", "east-midlands"],
    file: "data/uk_prices/pubwatch_north_midlands.json",
  },
} as const satisfies Record<string, { regions: readonly string[]; file: string }>;

export type PubWatchPackName = keyof typeof PUBWATCH_PACKS;

/**
 * The glass measures a PubWatch wine row may state. A smaller pour is a tasting
 * or dessert measure and a bottle is not a glass, so neither is read.
 */
const WINE_GLASS_ML: ReadonlySet<string> = new Set([...GLASS_ML, "150ml"]);

/** One priced row of a venue page, as printed. */
export type PubWatchPriceRow = {
  item: string;
  beer: string | null;
  heading: string;
  detail: string | null;
  price: string;
  stamp: string | null;
  date: string | null;
};

export type PubWatchObservation = {
  category: "beer" | "wine" | "other";
  drinkLabel: string;
  /** The colour a wine table states. */
  drinkSubtype?: (typeof WINE_COLOUR)[keyof typeof WINE_COLOUR];
  servingSize: string;
  priceGbp: number;
  observedAt: string;
};

/** The base-layer reference (`n123`, `w123`, `r123`) a venue path in one of the pack's regions names, or null. */
export function pubWatchVenueRef(pathname: string, pack: PubWatchPackName = "london"): string | null {
  const [, region, ref] = VENUE_PATH.exec(pathname) ?? [];
  if (!region || !ref) return null;
  const regions: readonly string[] = PUBWATCH_PACKS[pack].regions;
  return regions.includes(region) ? ref : null;
}

/** Words any pub name may carry, so a shared one does not show the same pub. */
const COMMON_NAME_WORDS = new Set(
  "the and a an of at on in bar kitchen pub inn hotel tavern arm tap house club cafe restaurant lounge company co".split(" "),
);

/** The page writes "King's" as `king-s`, and `pubNameSlug` writes it as `kings`. A plural `s` is dropped from each word. */
function nameWords(slug: string): string[] {
  return slug
    .replace(/-s(?=-|$)/g, "s")
    .split("-")
    .filter(Boolean)
    .map((word) => (word.length > 3 ? word.replace(/s$/, "") : word));
}

/**
 * The page turns an apostrophe and an accented letter alike into a hyphen, so `o-malley` is "O'Malley" and `c-pages`
 * is "Cépages". Both readings are tried: as printed, and with each lone letter joined to the next word.
 */
function pageNameReadings(slug: string): string[][] {
  const joined = slug.replace(/-s(?=-|$)/g, "s").replace(/(^|-)([b-z])-(?=[a-z])/g, "$1$2");
  return [nameWords(slug), nameWords(joined)];
}

function namesAgree(pageWords: readonly string[], osmWords: readonly string[]): boolean {
  const pageJoined = pageWords.join("");
  const osmJoined = osmWords.join("");
  if (pageJoined === osmJoined) return true;
  const page = new Set(pageWords.filter((word) => !COMMON_NAME_WORDS.has(word)));
  const osm = new Set(osmWords.filter((word) => !COMMON_NAME_WORDS.has(word)));
  const shared = [...page].filter((word) => osm.has(word)).length;
  return shared > 0 && (shared >= 2 || shared === page.size || shared === osm.size);
}

/**
 * Whether the pub a venue path names is the pub OSM names at that reference.
 * A renamed business keeps its OSM element, so a page under the old name
 * prices a pub that is gone. Distinctive words must agree sufficiently.
 * The OSM name is also read as the page writes it, each accented letter a hyphen ("Òran Mór" as `ran-m-r`).
 */
export function pubWatchPageNamesPub(pathname: string, osmName: string, branch?: BranchIdentity): boolean {
  // Node 350437645 kept FHRS 293882, its operator and its website when OSM
  // corrected White to Wild. The two names are distinct everywhere else.
  if (pathname === "/london/venue/london--white-swan--n350437645" &&
      osmName.toLowerCase() === "the wild swan" &&
      branch?.address === "99, Fetter Lane, London, EC4A 1BT" &&
      /^https?:\/\/wildswanlondon\.co\.uk\/?$/.test(branch.website ?? "")) return true;

  // Warwick's correction from Wonderbar to Wanderbar kept this exact
  // address and the same operator site. Do not generalise across branches.
  if (pathname === "/west-midlands/venue/rural-warwick--wonderbar--n2621232330" &&
      osmName === "Wanderbar" && branch?.address === "22, Swan Street, Warwick, CV34 4BJ" &&
      branch.website === "https://wanderbar.co.uk/") return true;

  const osmReadings = [
    nameWords(pubNameSlug(osmName.normalize("NFKD").replace(/\p{M}/gu, ""))),
    nameWords(pubNameSlug(osmName.normalize("NFC").replace(/[^\x00-\x7f]/g, "-"))),
  ];
  return pageNameReadings(pathname.split("/").pop()?.split("--")[1] ?? "").some((pageWords) =>
    osmReadings.some((osmWords) => namesAgree(pageWords, osmWords)),
  );
}

function isElement(node: Html.ChildNode): node is Html.Element {
  return "tagName" in node;
}

function attr(node: Html.Element, name: string): string | null {
  return node.attrs.find((entry) => entry.name === name)?.value ?? null;
}

function hasClass(node: Html.Element, name: string): boolean {
  return (attr(node, "class") ?? "").split(/\s+/).includes(name);
}

function descendants(node: Html.ParentNode): Html.Element[] {
  return node.childNodes.flatMap((child) => (isElement(child) ? [child, ...descendants(child)] : []));
}

function text(node: Html.ParentNode): string {
  return node.childNodes
    .map((child) => ("value" in child ? child.value : isElement(child) ? text(child) : ""))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** The priced rows of a venue page, trimmed to the facts the reading rule needs. */
export function pubWatchPriceRows(html: string): PubWatchPriceRow[] {
  return descendants(parseFragment(html))
    .filter((node) => node.tagName === "tr" && hasClass(node, "price-row") && attr(node, "data-price") !== null)
    .map((row) => {
      const cells = row.childNodes.filter(isElement);
      const heading = cells.find((cell) => cell.tagName === "th");
      const detail = heading ? descendants(heading).find((node) => node.tagName === "span") : undefined;
      const headingText = heading
        ? text({ ...heading, childNodes: heading.childNodes.filter((child) => !isElement(child) || child.tagName !== "span") })
        : "";
      const price = cells.find((cell) => cell.tagName === "td" && hasClass(cell, "price"));
      const stampCell = cells.find((cell) => cell.tagName === "td" && cell !== price);
      const spans = stampCell ? descendants(stampCell).filter((node) => node.tagName === "span") : [];
      const stamp = spans.find((node) => hasClass(node, "badge"));
      const date = spans.find((node) => !hasClass(node, "badge") && /^\d{2}\/\d{2}\/\d{4}$/.test(text(node)));
      return {
        item: attr(row, "data-item") ?? "",
        beer: attr(row, "data-beer"),
        heading: headingText,
        detail: detail ? text(detail) : null,
        price: price ? text(price) : "",
        stamp: stamp ? text(stamp) : null,
        date: date ? text(date) : null,
      };
    });
}

/** `19/10/2026` as `2026-10-19`, or null for an impossible or future day. */
function stampedDay(value: string | null, readAt: string): string | null {
  const match = value ? /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value) : null;
  if (!match) return null;
  const day = `${match[3]}-${match[2]}-${match[1]}`;
  const parsed = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) return null;
  return day <= readAt.slice(0, 10) ? day : null;
}

/** The wine colour each PubWatch wine table states, as a closed drink subtype. */
const WINE_COLOUR = { white_wine: "wine-white", red_wine: "wine-red" } as const;

/** A name a page prints where it holds no drink name. */
const PLACEHOLDER_NAME = /^(?:unknown|n\/a|tbc|-+)$/i;

/** The separator between a wine's name and its measure. A name can contain it too. */
const WINE_MEASURE_SEPARATOR = " · ";

/** An equivalent calculated from a different pour is not a sale price. */
function isCalculatedPubWatchWine(row: Pick<PubWatchObservation, "category" | "drinkLabel">): boolean {
  return row.category === "wine" && /\b(?:derived|calculated) from \d+(?:\.\d+)?\s*(?:cl|ml)\b/i.test(row.drinkLabel);
}

function isPublishable(observation: PubWatchObservation): boolean {
  if (isCalculatedPubWatchWine(observation) || PLACEHOLDER_NAME.test(observation.drinkLabel.trim())) return false;
  if (observation.category === "wine" && !WINE_GLASS_ML.has(observation.servingSize)) return false;
  const band = CATEGORY_PRICE_BANDS[observation.category === "other" ? "beer" : observation.category];
  return band !== undefined && observation.priceGbp >= band.minGbp && observation.priceGbp <= band.maxGbp;
}

// Reviewed menu supplements preserve the printed descriptor, even when the
// listing truncated it. Never infer a volume from a descriptive glass size.
const MENU_MEASURES = new Map<string, string>([
  ["small glass", "small"], ["small glass (ml not", "small"],
  ["small (SML, size not", "small"], ["large (volume not st", "large"],
  ["12.5cl", "125ml"], ["unlabelled small gla", "small"],
  ["small (ml not stated", "small"], ["small (S, glass size", "small"],
  ["S (small, volume not", "S"], ["regular (volume not", "regular"],
  ["medium (volume not s", "medium"], ["medium (ml not state", "medium"],
  ["medium (unlabelled;", "medium"], ["medium (size not sta", "medium"],
]);

// PubWatch sometimes names a house wine and explicitly withholds the variety.
// Preserve that description, including its qualification, without inferring a grape.
function matchesPrintedWine(label: string, subtype: string, printedName?: string): boolean {
  if (/^(?:unknown|n\/a|tbc)\b/i.test(label.trim()) || PLACEHOLDER_NAME.test(label.trim())) return false;
  const qualified = /\(variety not listed\)/i.test(label);
  if (printedName === undefined) return !qualified;
  if (typeof printedName !== "string") return false;
  // Quotation marks around a wine name are typography. Keep the source text
  // and require the same name, colour and origin in the display label.
  const quoted = /^'([\p{L} ]+)' (blanc|rouge), (.+)$/u.exec(printedName);
  if (quoted) {
    const colour = quoted[2] === "blanc" ? "white" : "red";
    return subtype === `wine-${colour}` &&
      label.toLowerCase() === `${quoted[1]} ${quoted[2]}, ${quoted[3]}`.toLowerCase();
  }
  const description = /^unknown \(house (white|red), variety not listed\)$/i.exec(printedName);
  if (!description) return !qualified && label.toLowerCase() === printedName.toLowerCase();
  const colour = description[1]!.toLowerCase();
  return subtype === `wine-${colour}` && label.toLowerCase() === `house ${colour} (variety not listed)`;
}

/** Only the separate reviewed supplement can contribute non-comparable wines.
 * An absent serving needs an explicit unknown marker in the printed evidence. */
export function isPubWatchMenuWine(row: Omit<PubWatchObservation, "servingSize"> & {
  servingSize?: string; printedMeasure: string; printedName?: string;
}, readAt: string): boolean {
  if (!Number.isFinite(Date.parse(readAt)) || row.category !== "wine" ||
      (row.drinkSubtype !== "wine-red" && row.drinkSubtype !== "wine-white") ||
      typeof row.drinkLabel !== "string" || !row.drinkLabel.trim() ||
      isCalculatedPubWatchWine(row) || !matchesPrintedWine(row.drinkLabel, row.drinkSubtype, row.printedName) ||
      !Number.isFinite(row.priceGbp) || !/^\d{4}-\d{2}-\d{2}$/.test(row.observedAt) ||
      !Number.isFinite(Date.parse(row.observedAt)) || new Date(row.observedAt).toISOString().slice(0, 10) !== row.observedAt ||
      row.observedAt > readAt.slice(0, 10)) return false;
  const band = CATEGORY_PRICE_BANDS.wine!;
  if (row.priceGbp < band.minGbp || row.priceGbp > band.maxGbp) return false;
  if (row.printedMeasure === "unknown") return row.servingSize === undefined;
  const serving = MENU_MEASURES.get(row.printedMeasure) ?? row.printedMeasure;
  return typeof serving === "string" && serving === row.servingSize &&
    (WINE_GLASS_ML.has(serving) || isMenuOnlyWineServing(serving));
}

/**
 * The rows that may be published, each exact reading once, in their order: a
 * named drink, a wine at a wine-glass measure, a figure inside its category's
 * price band. A figure outside the band is a misprint.
 */
export function publishablePubWatchRows<T extends PubWatchObservation>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (!isPublishable(row)) return false;
    const key = JSON.stringify(Object.entries(row).sort(([a], [b]) => a.localeCompare(b)));
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

type PagePrice = PubWatchObservation & {
  venueId: string;
  sourceUrl: string;
  replaces?: Pick<PubWatchObservation, "drinkLabel" | "observedAt" | "priceGbp">;
};

type RegionRead = { sourceId: string; readAt: string; rows: readonly PagePrice[] };

/** A changed name normally denotes a different wine. Only a reviewed link
 * to one exact earlier glass on this pub page can retire the old spelling. */
export function pubWatchRecordedRows(pack: RegionRead, rows: readonly PagePrice[], revisits: RegionRead | null): PagePrice[] {
  const updates = revisits ? publishablePubWatchRows(pubWatchPageAdditions(pack, revisits)) : [];
  const retired = new Set<PagePrice>();
  for (const wine of updates) {
    const prior = wine.replaces;
    if (!prior || wine.category !== "wine" || !prior.drinkLabel || !prior.observedAt ||
        !(prior.observedAt < wine.observedAt) || !Number.isFinite(prior.priceGbp)) continue;
    const matches = rows.filter((row) =>
      row.venueId === wine.venueId && row.sourceUrl === wine.sourceUrl && row.category === "wine" &&
      row.servingSize === wine.servingSize && (!row.drinkSubtype || row.drinkSubtype === wine.drinkSubtype) &&
      row.drinkLabel === prior.drinkLabel && row.priceGbp === prior.priceGbp && row.observedAt === prior.observedAt);
    if (matches.length === 1 && matches[0]) retired.add(matches[0]);
  }
  return rows.filter((row) => !retired.has(row) && !isCalculatedPubWatchWine(row)).concat(updates);
}

/**
 * The drink observations one venue page supports.
 *
 * A PRICE NEEDS ITS OWN DATED STAMP. A row without a PubWatch stamp and a day
 * is skipped. A beer row is a pint because the page prints its beer table
 * under "Beer (Pint)". A wine row needs a printed wine-glass measure, so a glass and a
 * bottle are never confused. A wine keeps the colour its table states, and a
 * placeholder name is replaced by the table's heading.
 */
export function readPubWatchVenue(rows: readonly PubWatchPriceRow[], readAt: string): PubWatchObservation[] {
  const observations: PubWatchObservation[] = [];
  for (const row of rows) {
    const observedAt = row.stamp ? stampedDay(row.date, readAt) : null;
    const price = /^£(\d{1,3}(?:\.\d{2})?)$/.exec(row.price);
    if (!observedAt || !price) continue;
    const priceGbp = Number(price[1]);
    if (row.item === "beer" && row.beer && row.heading) {
      const category = row.beer === "cider" ? "other" : normalizeSiteHarvestLedgerRow({ category: "beer", drinkLabel: row.heading }).category;
      observations.push({ category: category === "other" ? "other" : "beer", drinkLabel: row.heading, servingSize: "Pint", priceGbp, observedAt });
    } else if ((row.item === "white_wine" || row.item === "red_wine") && row.detail) {
      const at = row.detail.lastIndexOf(WINE_MEASURE_SEPARATOR);
      if (at < 0) continue;
      const name = row.detail.slice(0, at).trim();
      const measure = row.detail.slice(at + WINE_MEASURE_SEPARATOR.length).trim().toLowerCase();
      const drinkLabel = PLACEHOLDER_NAME.test(name) ? row.heading : name;
      if (!drinkLabel || !measure) continue;
      observations.push({ category: "wine", drinkLabel, drinkSubtype: WINE_COLOUR[row.item], servingSize: measure, priceGbp, observedAt });
    }
  }
  return publishablePubWatchRows(observations);
}

// What one PubWatch UK venue page states that PubMaxx may take: a drink's
// price, the drink, the measure, the day PubWatch dated the price and the page.
//
// The registry row `pubwatch-uk` (lib/harvest/sourceRegistry.ts) is the
// permission and names the exception. This module is the reading rule: a price
// is taken only when its own row carries a dated PubWatch stamp. The day the
// page was read never dates a price. Food rows, offers and specials are left out.

import { parseFragment, type DefaultTreeAdapterTypes as Html } from "parse5";

import { CATEGORY_PRICE_BANDS, pubNameSlug } from "@/lib/harvest/ukPriceCrawl";
import { normalizeSiteHarvestLedgerRow } from "@/lib/siteHarvestLedgerCore";

export const PUBWATCH_SOURCE_ID = "pubwatch-uk";
export const PUBWATCH_PUBLISHER = "PubWatch UK";

/** A venue page path: `/<region>/venue/<town>--<pub>--<ref>`. The trailing OSM reference names the pub. */
const VENUE_PATH = /^\/([a-z-]+)\/venue\/[a-z0-9-]+--([nwr]\d+)$/;

/** Each committed PubWatch price pack and the site regions it reads. */
export const PUBWATCH_PACKS = {
  london: { regions: ["london"], file: "data/uk_prices/pubwatch.json" },
  "south-scotland-wales": {
    regions: ["scotland"],
    file: "data/uk_prices/pubwatch_south_scotland_wales.json",
  },
} as const satisfies Record<string, { regions: readonly string[]; file: string }>;

export type PubWatchPackName = keyof typeof PUBWATCH_PACKS;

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
  if (pageWords.length > osmWords.length && osmJoined.length === pageJoined.length + 1) {
    for (let i = 0; i < osmJoined.length; i += 1) {
      if (osmJoined.slice(0, i) + osmJoined.slice(i + 1) === pageJoined) return true;
    }
  }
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
export function pubWatchPageNamesPub(pathname: string, osmName: string): boolean {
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

/**
 * The drink observations one venue page supports.
 *
 * A PRICE NEEDS ITS OWN DATED STAMP. A row without a PubWatch stamp and a day
 * is skipped. A beer row is a pint because the page prints its beer table
 * under "Beer (Pint)". A wine row needs a printed measure, so a glass and a
 * bottle are never confused. A figure outside the category's price band is
 * skipped as a misprint.
 */
export function readPubWatchVenue(rows: readonly PubWatchPriceRow[], readAt: string): PubWatchObservation[] {
  const observations: PubWatchObservation[] = [];
  for (const row of rows) {
    const observedAt = row.stamp ? stampedDay(row.date, readAt) : null;
    const price = /^£(\d{1,3}(?:\.\d{2})?)$/.exec(row.price);
    if (!observedAt || !price) continue;
    const priceGbp = Number(price[1]);
    let observation: PubWatchObservation | null = null;
    if (row.item === "beer" && row.beer && row.heading) {
      const category = row.beer === "cider" ? "other" : normalizeSiteHarvestLedgerRow({ category: "beer", drinkLabel: row.heading }).category;
      observation = { category: category === "other" ? "other" : "beer", drinkLabel: row.heading, servingSize: "Pint", priceGbp, observedAt };
    } else if ((row.item === "white_wine" || row.item === "red_wine") && row.detail) {
      const [label, measure] = row.detail.split(" · ").map((part) => part.trim());
      if (label && measure && /^\d{2,4}ml$/i.test(measure)) {
        observation = { category: "wine", drinkLabel: label, servingSize: measure.toLowerCase(), priceGbp, observedAt };
      }
    }
    const band = observation ? CATEGORY_PRICE_BANDS[observation.category === "other" ? "beer" : observation.category] : undefined;
    if (observation && band && priceGbp >= band.minGbp && priceGbp <= band.maxGbp) observations.push(observation);
  }
  return observations;
}

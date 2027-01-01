import Link from "next/link";
import type { Route } from "next";
import { Suspense, type ComponentProps, type ReactNode } from "react";
import PriceBadge from "@/components/PriceBadge";
import { venueMenuNote } from "@/lib/menuTerms";
import { pubDrinkAnchor } from "@/lib/pubDrinkAnchor.server";
import { normalizeBeer } from "@/lib/beers";
import { isBranchBeerMenu } from "@/lib/branchPriceSource";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { isValidObservedOn } from "@/lib/priceHistory";
import { isValidObservedAt } from "@/lib/priceUpdateRowShape";
import { londonDayKey } from "@/lib/londonHour";
import type { PubPintRow } from "@/lib/pubPintRows";
import { effectiveBeerServing, isBeerPintBundleRow, isRecordedPintPrice } from "@/lib/beerPintServing";
import { hasIrishPintSize } from "@/lib/priceRowEligibility.mjs";
import { currentIrishMenuRows, earlierIrishPintLabel } from "@/lib/iePriceRow";
import { withoutEarlierMenuCopies } from "@/lib/menuPriceColumns";
import { columnPriceLabel, menuServingLabel } from "@/lib/menuServingLabel";
import { categoryLabel, DRINK_CATEGORIES, isDrinkCategory, menuCategoryLabel, menuDrinkName, type DrinkCategory } from "@/lib/drinks";
import { canDisplayMenuDay } from "@/lib/ukBasePintDay.server";
import { isListedMenuRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { ListedPint } from "@/lib/ukBaseListedPrice.mjs";
import type { UkPriceBundleReadStatus } from "@/lib/ukPriceBundle.server";
import type { VenueAliasResolver } from "@/lib/venueAliases";
import { formatPrice } from "@/lib/venues";
import type { PriceCurrency } from "@/lib/formatGbp";

import { splitGuestAles } from "./GuestAles";
import type { ShownPintRead } from "./PubPint";

export type MenuLine = {
  name: string;
  serving: string | null;
  price: string;
  category: DrinkCategory;
  pintPrice: number | null;
  venueId?: string;
  terms?: string;
  pintListDate?: string | null;
  abv?: number;
  observedAt?: string;
  id?: string;
  aliases?: string[];
};
type Rows = MenuLine[];
type PublishedId = VenueAliasResolver["canonical"];

// A maker can sell gin and vodka under one name. A shot, on the other
// hand, can be another listing for the same spirit.
const namedSpirits = new Set<DrinkCategory>(["gin", "vodka", "rum", "whisky"]);

function menuRows(prices: readonly UkPriceBundleRow[], currency: PriceCurrency = "GBP", publishedId?: PublishedId): Rows {
  const seen = new Map<string, Set<DrinkCategory>>();
  return withoutEarlierMenuCopies(currentIrishMenuRows(prices.filter(isListedMenuRow))).flatMap((row) => {
    const category = isDrinkCategory(row.category) ? row.category : "other";
    const name = row.drinkLabel ?? (isDrinkCategory(row.category) ? categoryLabel(row.category) : row.category);
    const size = row.priceColumn === undefined
      ? menuServingLabel(row.category, row.servingSize ?? null, row.drinkLabel, row.publisher, "menu", row.assumedPint, row.venueId)
      : columnPriceLabel(row.priceColumn);
    const serving = size && size.toLowerCase() !== "unknown" && size.toLowerCase() !== name.trim().toLowerCase() ? size : null;
    const price = formatPrice(row.priceGbp, currency);
    const key = JSON.stringify([name, serving?.toLowerCase(), price]);
    const kinds = seen.get(key);
    if (kinds) {
      if (kinds.has(category) || !namedSpirits.has(category)) return [];
      if (![...kinds].every((kind) => namedSpirits.has(kind))) return [];
      kinds.add(category);
    } else {
      seen.set(key, new Set([category]));
    }
    const pint = !row.menuOnly && isBeerPintBundleRow(row);
    const measured = !row.assumedPint && row.drinkLabel && serving && row.servingSize?.trim() &&
      !/^(unknown|not stated|pint \(assumed\))$/i.test(row.servingSize.trim()) && row.priceColumn === undefined;
    const observedAt = measured && isValidObservedAt(row.observedAt, Date.now()) &&
      isValidObservedOn(row.observedAt.slice(0, 10), Infinity) && canDisplayMenuDay(row, publishedId) ? row.observedAt : undefined;
    return [{ name, serving, price, category, observedAt, venueId: row.venueId, terms: row.restaurantTerms, abv: row.abv, pintPrice: pint ? row.priceGbp : null }];
  });
}

/** The drink a listed pint price was read for on that day. A stated pint comes before an assumed one. */
export function pintNameAt(prices: readonly UkPriceBundleRow[], [pence, observedOn]: ListedPint): string | null {
  const read = prices.filter((row) => row.standing === "listed" && !row.menuOnly && row.drinkLabel && isBeerPintBundleRow(row)
    && Math.round(row.priceGbp * 100) === pence && londonDayKey(Date.parse(row.observedAt)) === observedOn);
  return (read.find((row) => /^(?:pint|568 ?ml)$/i.test(row.servingSize ?? "")) ?? read[0])?.drinkLabel ?? null;
}

// Match the whole name on individual menus. A brand search can match a
// different beer from the same brewery, such as Camden Pale and Camden Hells.
function pourName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ")
    .replace(/^birra moretti$/, "moretti")
    .replace(/^inch(?:['’]s)?(?: cider)?$/, "inch");
}

export function pintsOutsideMenu(prices: readonly UkPriceBundleRow[], pints: PubPintRow[]): PubPintRow[] {
  if (!pints.length) return pints;
  const listed = prices.filter((row) => row.drinkLabel && !row.menuOnly && isListedMenuRow(row) &&
    (isBeerPintBundleRow(row) || (row.servingSize === "unknown" && isRecordedPintPrice(row)) ||
      (row.category === "other" && pourName(row.drinkLabel) === "inch")));
  return pints.filter((pint) => !listed.some((row) => {
    const name = pourName(pint.name);
    if (pourName(row.drinkLabel!) !== name) {
      const previous = earlierIrishPintLabel(row);
      if (!previous || pourName(previous) !== name) return false;
    }
    const serving = effectiveBeerServing(row.category, row.servingSize ?? null, row.drinkLabel);
    const irishSize = hasIrishPintSize(row);
    if (!irishSize && !/^(?:pint|568 ?ml)$/i.test(serving ?? "")) return false;
    if (row.priceGbp === pint.price) return true;
    // A defaulted size can repeat the same amount, but cannot retire a different price.
    const stated = irishSize || /^(?:pint|568 ?ml|(?:1\s*)?pt)$/i.test(row.servingSize?.trim() ?? "");
    return !row.assumedPint && stated && !!pint.receipt.observedOn &&
      londonDayKey(Date.parse(row.observedAt)) > pint.receipt.observedOn;
  }));
}

// The older London price list and the new branch menu can name the same
// pint. Only a matching pint replaces it. A half pint never hides a full one.
export function branchMenuWithPints(prices: readonly UkPriceBundleRow[], pints: readonly PubPintRow[], publishedId?: PublishedId): Rows | null {
  if (!prices.some((row) => row.lane === "listing-site" && isBranchBeerMenu(row.sourceUrl)
    && isBeerPintBundleRow(row) && isListedMenuRow(row))) return null;
  const rows = menuRows(prices, "GBP", publishedId);
  if (!pints.length) return rows;
  const key = (name: string) => normalizeBeer(name) ?? name.trim().toLowerCase();
  const listed = prices.filter((row) => row.drinkLabel && !row.menuOnly && isBeerPintBundleRow(row) && isListedMenuRow(row));
  for (const pint of pints) {
    const name = key(pint.name);
    const held = listed.some((row) => key(row.drinkLabel!) === name && (
      row.priceGbp === pint.price || (pint.receipt.observedOn && londonDayKey(Date.parse(row.observedAt)) >= pint.receipt.observedOn)
    ));
    if (!held) rows.push({ name: pint.name, serving: null, price: formatPrice(pint.price), category: "beer", pintPrice: null, pintListDate: pint.receipt.observedOn });
  }
  return rows;
}

const PINTS_ANCHOR = "pub-pints-title";

function DrinkList({ rows, id, label }: { rows: Rows; id?: string; label?: string }) {
  return (
    <ul className="pubPage__pints" id={id} aria-label={label}>
      {rows.map(({ id, aliases, name, category, abv, serving, price }, index) => (
        <li key={index} id={id}>
          <div>
            <span>{(aliases ?? []).reduceRight<ReactNode>((label, anchor) =>
              <span id={anchor}>{label}</span>, menuDrinkName({ name, category, abv }))}</span>
            {serving ? <p>{serving}</p> : null}
          </div>
          <PriceBadge>{price}</PriceBadge>
        </li>
      ))}
    </ul>
  );
}

// Older links name the pint list. A combined menu holds the pints, so the anchor
// moves to the first visible place that shows them.
function DrinkMenu({ rows, pintAnchor }: { rows: Rows; pintAnchor: boolean }) {
  if (rows.length <= 24) {
    // Short menus do not have category headings. Identify both spirits inline.
    const labelled = rows.map((row) => {
      const shared = namedSpirits.has(row.category) && rows.some((other) =>
        other.name === row.name && other.category !== row.category && namedSpirits.has(other.category));
      return shared ? { ...row, name: `${row.name} (${categoryLabel(row.category)})` } : row;
    });
    return <DrinkList rows={labelled} id={pintAnchor ? PINTS_ANCHOR : undefined} />;
  }
  const firstPints = rows.filter((row) => row.pintPrice !== null)
    .sort((a, b) => a.pintPrice! - b.pintPrice!).slice(0, 6);
  const groups = new Map<DrinkCategory, Rows>();
  for (const row of rows) {
    if (firstPints.includes(row)) continue;
    const group = groups.get(row.category) ?? [];
    group.push(row);
    groups.set(row.category, group);
  }
  const pintGroup = pintAnchor && !firstPints.length && groups.has("beer");
  return (
    <>
      {firstPints.length > 0 && (
        <DrinkList rows={firstPints} id={pintAnchor ? PINTS_ANCHOR : undefined} label="Pint prices" />
      )}
      {DRINK_CATEGORIES.map((category) => {
        const group = groups.get(category);
        if (!group) return null;
        const pints = pintGroup && category === "beer";
        return (
          <details key={category} className="pubPage__drinkGroup" id={pints ? PINTS_ANCHOR : undefined} open={pints || undefined}>
            <summary>
              {category === "beer" && firstPints.length ? "More beer" : menuCategoryLabel(category, group)} ({group.length})
            </summary>
            <DrinkList rows={group} />
          </details>
        );
      })}
    </>
  );
}

// Each line keeps the first anchor its name, serving and price give.
function withAnchors(rows: Rows): Rows {
  const anchors = new Set<string>();
  return rows.map((row) => {
    const anchor = pubDrinkAnchor(row.name, row.serving, row.price);
    const id = anchors.has(anchor) ? undefined : anchor;
    anchors.add(anchor);
    return { ...row, id };
  });
}

export function DrinkPricesSection({ prices, venueName, branchMenu, mapLink, hasPriceRecord = false, pintAnchor = false, currency = "GBP" }: {
  venueName?: string;
  branchMenu?: Rows;
  mapLink?: { venueName: string; href: Route };
  prices: { status: UkPriceBundleReadStatus; rows: readonly UkPriceBundleRow[]; publishedId?: PublishedId };
  /** The page's price record already explains an empty read. */
  hasPriceRecord?: boolean;
  /** No separate pint list is shown, so this menu answers links to it. */
  pintAnchor?: boolean;
  currency?: PriceCurrency;
}) {
  const menu = withAnchors(branchMenu ?? menuRows(prices.rows, currency, prices.publishedId));
  const { rows, guests } = currency === "GBP" && prices.status === "ready" && menu.length
    ? splitGuestAles(prices.rows, menu) : { rows: menu, guests: null };
  const menuNote = venueMenuNote(prices.rows[0]?.venueId);
  if (prices.status !== "unavailable" && rows.length === 0 && !guests && hasPriceRecord) return null;
  const name = venueName ?? mapLink?.venueName;
  // The cheapest pint of the newest reading, which is how the price at the top of the page is chosen.
  const day = (row: MenuLine) => londonDayKey(Date.parse(row.observedAt!));
  const example = rows.filter((row) => row.observedAt && row.pintPrice !== null)
    .sort((x, y) => day(y).localeCompare(day(x)) || x.pintPrice! - y.pintPrice!)[0] ?? rows.find((row) => row.observedAt);
  return (
    <section className="pubPage__section pubPage__drinks" aria-labelledby="pub-drinks-title">
      <h2 id="pub-drinks-title">{name && rows.length ? `Drinks menu at ${name}` : "Drink prices"}</h2>
      {name && prices.status === "ready" && example?.observedAt && (
        <p className="pubPage__note">
          {example.name} ({example.serving}) was listed at {example.price} on{" "}
          <time dateTime={example.observedAt}>{formatObservedDate(new Date(example.observedAt))}</time>.
        </p>
      )}
      {rows.length > 0 && mapLink && (
        <Link<string> className="pubPage__action pubPage__drinkMap" data-pub-action="map" href={mapLink.href} prefetch={false}>
          See {mapLink.venueName} on the map
        </Link>
      )}
      {rows.length > 0 && menuNote && <p className="pubPage__note">{menuNote}</p>}
      {prices.status === "unavailable" ? (
        <p role="status">Couldn’t load drink prices.</p>
      ) : rows.length ? <DrinkMenu rows={rows} pintAnchor={pintAnchor} /> : <p>No regular drink prices listed yet.</p>}
      {guests}
    </section>
  );
}

type UnlessLoggedProps<Shown> = ComponentProps<typeof DrinkPricesSection> & { shown: Shown };

function UnlessLogged({ shown, ...section }: UnlessLoggedProps<ShownPintRead>) {
  const none = shown.answered && !shown.logged?.length && (!shown.pint || shown.pint.estimated);
  return none ? <DrinkPricesSection {...section} /> : null;
}

async function UnlessLoggedRead({ shown, ...section }: UnlessLoggedProps<Promise<ShownPintRead>>) {
  return <UnlessLogged {...section} shown={await shown} />;
}

/** The empty line stands only once the logged prices answered and held none. Until then the section keeps its height. */
export function DrinkPricesUnlessLogged({ shown, finished, ...section }: UnlessLoggedProps<Promise<ShownPintRead>> & {
  finished: ShownPintRead | null;
}) {
  if (section.prices.status === "unavailable" || menuRows(section.prices.rows, section.currency, section.prices.publishedId).length > 0) return <DrinkPricesSection {...section} />;
  if (finished) return <UnlessLogged {...section} shown={finished} />;
  return (
    <Suspense fallback={<div className="pubPage__held" aria-hidden="true"><DrinkPricesSection {...section} /></div>}>
      <UnlessLoggedRead {...section} shown={shown} />
    </Suspense>
  );
}

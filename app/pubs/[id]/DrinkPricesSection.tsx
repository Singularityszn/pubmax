import Link from "next/link";
import type { Route } from "next";
import PriceBadge from "@/components/PriceBadge";
import { pubDrinkAnchor } from "@/lib/pubDrinkAnchor.server";
import { normalizeBeer } from "@/lib/beers";
import { isBranchBeerMenu } from "@/lib/branchPriceSource";
import { londonDayKey } from "@/lib/londonHour";
import type { PubPintRow } from "@/lib/pubPintRows";
import { effectiveBeerServing, isBeerPintBundleRow, isRecordedPintPrice } from "@/lib/beerPintServing";
import { withoutEarlierMenuCopies } from "@/lib/menuPriceColumns";
import { columnPriceLabel, menuServingLabel } from "@/lib/menuServingLabel";
import { categoryLabel, DRINK_CATEGORIES, isDrinkCategory, type DrinkCategory } from "@/lib/drinks";
import { isListedMenuRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { formatPrice } from "@/lib/venues";

type Line = {
  name: string;
  serving: string | null;
  price: string;
  category: DrinkCategory;
  pintPrice: number | null;
  id?: string;
};
type Rows = Line[];

function menuRows(prices: readonly UkPriceBundleRow[]): Rows {
  const seen = new Set<string>();
  return withoutEarlierMenuCopies(prices.filter(isListedMenuRow)).flatMap((row) => {
    const category = isDrinkCategory(row.category) ? row.category : "other";
    const name = row.drinkLabel ?? (isDrinkCategory(row.category) ? categoryLabel(row.category) : row.category);
    const size = row.priceColumn === undefined
      ? menuServingLabel(row.category, row.servingSize ?? null, row.drinkLabel, row.publisher)
      : columnPriceLabel(row.priceColumn);
    const serving = size && size.toLowerCase() !== "unknown" && size.toLowerCase() !== name.trim().toLowerCase() ? size : null;
    const price = formatPrice(row.priceGbp);
    const key = JSON.stringify([name, serving?.toLowerCase(), price]);
    if (seen.has(key)) return [];
    seen.add(key);
    const pint = !row.menuOnly && isBeerPintBundleRow(row);
    return [{ name, serving, price, category, pintPrice: pint ? row.priceGbp : null }];
  });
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
    if (pourName(row.drinkLabel!) !== pourName(pint.name)) return false;
    const serving = effectiveBeerServing(row.category, row.servingSize ?? null, row.drinkLabel);
    if (!/^(?:pint|568 ?ml)$/i.test(serving ?? "")) return false;
    if (row.priceGbp === pint.price) return true;
    // A defaulted size can repeat the same amount, but cannot retire a different price.
    return /^(?:pint|568 ?ml|(?:1\s*)?pt)$/i.test(row.servingSize?.trim() ?? "") && !!pint.receipt.observedOn &&
      londonDayKey(Date.parse(row.observedAt)) > pint.receipt.observedOn;
  }));
}

// The older London price list and the new branch menu can name the same
// pint. Only a matching pint replaces it. A half pint never hides a full one.
export function branchMenuWithPints(prices: readonly UkPriceBundleRow[], pints: readonly PubPintRow[]): Rows | null {
  if (!prices.some((row) => row.lane === "listing-site" && isBranchBeerMenu(row.sourceUrl)
    && isBeerPintBundleRow(row) && isListedMenuRow(row))) return null;
  const rows = menuRows(prices);
  if (!pints.length) return rows;
  const key = (name: string) => normalizeBeer(name) ?? name.trim().toLowerCase();
  const listed = prices.filter((row) => row.drinkLabel && !row.menuOnly && isBeerPintBundleRow(row) && isListedMenuRow(row));
  for (const pint of pints) {
    const name = key(pint.name);
    const held = listed.some((row) => key(row.drinkLabel!) === name && (
      row.priceGbp === pint.price || (pint.receipt.observedOn && londonDayKey(Date.parse(row.observedAt)) >= pint.receipt.observedOn)
    ));
    if (!held) rows.push({ name: pint.name, serving: null, price: formatPrice(pint.price), category: "beer", pintPrice: null });
  }
  return rows;
}

const PINTS_ANCHOR = "pub-pints-title";

function DrinkList({ rows, id, label }: { rows: Rows; id?: string; label?: string }) {
  return (
    <ul className="pubPage__pints" id={id} aria-label={label}>
      {rows.map(({ id, name, serving, price }, index) => (
        <li key={index} id={id}>
          <div>
            <span>{name}</span>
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
  if (rows.length <= 24) return <DrinkList rows={rows} id={pintAnchor ? PINTS_ANCHOR : undefined} />;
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
              {category === "beer" && firstPints.length ? "More beer" : categoryLabel(category)} ({group.length})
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

export function DrinkPricesSection({ prices, branchMenu, mapLink, hasPriceRecord = false, pintAnchor = false }: {
  branchMenu?: Rows;
  mapLink?: { venueName: string; href: Route };
  prices: Awaited<ReturnType<typeof ukPriceBundleRowsFor>>;
  /** The page's price record already explains an empty read. */
  hasPriceRecord?: boolean;
  /** No separate pint list is shown, so this menu answers links to it. */
  pintAnchor?: boolean;
}) {
  const rows = withAnchors(branchMenu ?? menuRows(prices.rows));
  if (prices.status !== "unavailable" && rows.length === 0 && hasPriceRecord) return null;
  return (
    <section className="pubPage__section pubPage__drinks" aria-labelledby="pub-drinks-title">
      <h2 id="pub-drinks-title">Drink prices</h2>
      {rows.length > 0 && mapLink && (
        <Link<string> className="pubPage__action pubPage__drinkMap" data-pub-action="map" href={mapLink.href} prefetch={false}>
          See {mapLink.venueName} on the map
        </Link>
      )}
      {prices.status === "unavailable" ? (
        <p role="status">The price record did not answer just now.</p>
      ) : rows.length ? <DrinkMenu rows={rows} pintAnchor={pintAnchor} /> : <p>No drink prices here yet.</p>}
    </section>
  );
}

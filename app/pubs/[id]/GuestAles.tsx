import "server-only";

import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { formatGbp } from "@/lib/formatGbp";
import { isListedMenuRow, isValidUkPriceBundleRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

type MenuLine = { name: string; serving: string | null; price: string; fromPintList?: true };

// Only the pub's own dated menu can unlock its rotating taps. These rates
// stay here on the page, outside price comparisons and the ordinary menu.
export function GuestAles({ prices, menu }: { prices: readonly UkPriceBundleRow[]; menu: readonly MenuLine[] }) {
  const first = prices.find(row => row.guestAleVenueId && isValidUkPriceBundleRow(row));
  if (!first || !prices.some(row => row.venueId === first.venueId && row.publisher === first.publisher &&
      row.sourceUrl === first.sourceUrl && row.observedAt === first.observedAt && isListedMenuRow(row))) return null;
  const { observedAt } = first;
  // The separate pint list omits the measure in its visible label and existing anchors.
  const listed = new Set(menu.map(row => JSON.stringify([
    row.name, row.fromPintList ? "pint" : row.serving?.toLowerCase(), row.price,
  ])));
  const ales = new Map<string, { strength: string; measures: string[] }>();
  for (const row of prices) {
    if (row.guestAleVenueId !== first.venueId || row.sourceUrl !== first.sourceUrl || row.observedAt !== observedAt ||
        !isValidUkPriceBundleRow(row) || !row.drinkLabel || !row.servingSize || !row.abv) continue;
    const name = row.drinkLabel;
    const price = formatGbp(row.priceGbp);
    if (listed.has(JSON.stringify([name, row.servingSize.toLowerCase(), price]))) continue;
    const ale = ales.get(name) ?? { strength: row.abv.toFixed(1) + "%", measures: new Array<string>() };
    ale.measures.push(`${row.servingSize}\u00a0${price}`);
    ales.set(name, ale);
  }
  if (!ales.size) return null;
  return (
    <details className="pubPage__drinkGroup">
      <summary>Guest ales ({ales.size})</summary>
      <p className="pubPage__note">
        Listed on <time dateTime={observedAt}>{formatObservedDate(new Date(observedAt))}</time>.
        {" "}The taps change. Ask what’s pouring.
      </p>
      <ul className="pubPage__pints">
        {Array.from(ales, ([name, { strength, measures }]) => (
          <li key={name}>
            <div>
              <span>{name} · {strength}</span>
              <p>{measures.join(" · ")}</p>
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}

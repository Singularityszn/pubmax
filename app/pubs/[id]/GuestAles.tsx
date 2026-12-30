import "server-only";

import pack from "@/data/pintchecker_guest_rates.json";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { formatPence } from "@/lib/formatGbp";
import { isListedMenuRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

const branches = new Map(Object.entries(pack.branches));
type MenuLine = { name: string; serving: string | null; price: string; fromPintList?: true };

// Only the pub's own dated menu can unlock its rotating taps. These rates
// stay here on the page, outside price comparisons and the ordinary menu.
export function GuestAles({ prices, menu }: { prices: readonly UkPriceBundleRow[]; menu: readonly MenuLine[] }) {
  const receipt = prices.find(row => {
    const branch = branches.get(row.venueId);
    return branch && row.publisher === pack.publisher && row.sourceUrl === pack.source + branch.ref &&
      row.observedAt === branch.observedAt && isListedMenuRow(row);
  });
  if (!receipt) return null;
  const { rates, observedAt } = branches.get(receipt.venueId)!;
  // The separate pint list omits the measure in its visible label and existing anchors.
  const listed = new Set(menu.map(row => JSON.stringify([
    row.name, row.fromPintList ? "pint" : row.serving?.toLowerCase(), row.price,
  ])));
  const ales = rates.flatMap(([product, ...amounts]) => {
    const [name, strength] = pack.products[product!]!;
    const measures = amounts.flatMap((pence, index) => {
      const size = pack.measurements[index]!;
      const price = formatPence(pence);
      if (listed.has(JSON.stringify([name, size.toLowerCase(), price]))) return [];
      return [`${size}\u00a0${price}`];
    });
    return measures.length ? [{ name, strength, measures }] : [];
  });
  if (!ales.length) return null;
  return (
    <details className="pubPage__drinkGroup">
      <summary>Guest ales ({ales.length})</summary>
      <p className="pubPage__note">
        Listed on <time dateTime={observedAt}>{formatObservedDate(new Date(observedAt))}</time>.
        {" "}The taps change. Ask what’s pouring.
      </p>
      <ul className="pubPage__pints">
        {ales.map(({ name, strength, measures }) => (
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

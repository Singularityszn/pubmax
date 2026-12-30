import type { Route } from "next";

import Link from "next/link";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";

import PriceBadge from "@/components/PriceBadge";
import ComparisonEntry from "@/components/tools/ComparisonEntry";

import { formatDrinkTagName } from "@/lib/drinkTagName";
import {
  nearbyAreaSuffix,
  type PricedLandingRow,
} from "@/lib/pricedLanding";
import { currencyForVenueId } from "@/lib/formatGbp";
import { formatPrice } from "@/lib/venues";

/**
 * The ONE ranked price list every governed landing page prints.
 *
 * `role="list"` is explicit because `list-style: none` drops list semantics in
 * Safari, and the rank is marked presentational: the ordered list already gives
 * a screen reader the position, and a name on a bare span is prohibited so an
 * `aria-label` there is dropped.
 */
export default function PricedLandingRows({
  rows,
  rowAction,
  compareRows = false,
  pintBand = true,
}: {
  rows: readonly PricedLandingRow[];
  rowAction?: (row: PricedLandingRow) => { href: Route; label: string };
  compareRows?: boolean;
  /** The colour bands are cut from pint prices, so a list of another drink stays neutral. */
  pintBand?: boolean;
}) {
  return (
    <ol className="drinkBrandDirectory__list" role="list">
      {rows.map((row) => {
        const action = rowAction?.(row);
        return (
          <li className="drinkBrandDirectory__row" key={row.venueId}>
            <span className="drinkBrandDirectory__rank" aria-hidden="true">
              {row.rank}
            </span>
            <div className="drinkBrandDirectory__details">
              <Link
                className="drinkBrandDirectory__venue"
                prefetch={false}
                href={`/pubs/${encodeURIComponent(row.venueId)}#ledger`}
                aria-label={row.branchAddress ? `${row.venueName}, ${row.branchAddress}` : undefined}
              >
                {row.venueName}
              </Link>
              <span
                className="drinkBrandDirectory__borough"
                title={`${row.branchAddress ? `${row.branchAddress}, ` : ""}${row.borough}${nearbyAreaSuffix(row)}`}
              >
                {row.branchAddress ? (
                  <>
                    <span>{row.branchAddress}</span>
                    <br />
                  </>
                ) : null}
                {row.borough}{nearbyAreaSuffix(row)}
              </span>
              <span className="drinkBrandDirectory__pint">
                {formatDrinkTagName(row.pintName)}
              </span>

              {action ? (
                <Link<string>
                  className="drinkBrandDirectory__contribution"
                  prefetch={false}
                  href={action.href}
                >
                  {action.label}
                </Link>
              ) : null}
              {compareRows ? <ComparisonEntry className="drinkBrandDirectory__contribution"
                seed={{ venueId: row.venueId, category: "beer", drinkLabel: row.pintName, serving: "pint" }} /> : null}
            </div>
            <PriceBadge
              variant="current"
              className="drinkBrandDirectory__price"
              band={pintBand && currencyForVenueId(row.venueId) === "GBP" ? priceBand(row.priceGbp, priceBandAreaForVenue(row.venueId)) : null}
            >
              {formatPrice(row.priceGbp, currencyForVenueId(row.venueId))}
            </PriceBadge>
          </li>
        );
      })}
    </ol>
  );
}

import type { Route } from "next";

import Link from "next/link";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";

import PriceBadge from "@/components/PriceBadge";

import { formatDrinkTagName } from "@/lib/drinkTagName";
import {
  type PricedLandingRow,
} from "@/lib/pricedLanding";
import { formatPrice } from "@/lib/venues";

/**
 * The ONE ranked price list every governed landing page prints.
 *
 * `role="list"` is explicit because `list-style: none` drops list semantics in
 * Safari, and the rank is marked presentational: the ordered list already gives
 * a screen reader the position, and a name on a bare span is prohibited so an
 * `aria-label` there is dropped.
 *
 * EVERY row states its own publisher status beside its own figure
 * (docs/VOICE.md), rank 1 included: the hero's copy sits above the h1 and the
 * actions, so a reader scrolled to the list would otherwise meet the cheapest
 * price on the page with nothing saying where it came from.
 */
export default function PricedLandingRows({
  rows,
  rowAction,
}: {
  rows: readonly PricedLandingRow[];
  rowAction?: (row: PricedLandingRow) => { href: Route; label: string };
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
            <div
              className={
                action
                  ? "drinkBrandDirectory__details drinkBrandDirectory__details--withAction"
                  : "drinkBrandDirectory__details"
              }
            >
              <Link
                className="drinkBrandDirectory__venue"
                href={`/pubs/${encodeURIComponent(row.venueId)}#ledger`}
                aria-label={row.branchAddress ? `${row.venueName}, ${row.branchAddress}` : undefined}
              >
                {row.venueName}
              </Link>
              <span
                className="drinkBrandDirectory__borough"
                title={`${row.branchAddress ? `${row.branchAddress}, ` : ""}${row.borough}${row.nearbyArea ? `, near ${row.nearbyArea}` : ""}`}
              >
                {row.branchAddress ? (
                  <>
                    <span>{row.branchAddress}</span>
                    <br />
                  </>
                ) : null}
                {row.borough}{row.nearbyArea ? `, near ${row.nearbyArea}` : ""}
              </span>
              <span className="drinkBrandDirectory__pint">
                {formatDrinkTagName(row.pintName)}
              </span>

              {action ? (
                <Link
                  className="drinkBrandDirectory__contribution"
                  href={action.href}
                >
                  {action.label}
                </Link>
              ) : null}
            </div>
            <PriceBadge
              variant="current"
              className="drinkBrandDirectory__price"
              band={priceBand(row.priceGbp, priceBandAreaForVenue(row.venueId))}
            >
              {formatPrice(row.priceGbp)}
            </PriceBadge>
          </li>
        );
      })}
    </ol>
  );
}

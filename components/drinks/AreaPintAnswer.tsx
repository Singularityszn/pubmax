import PintDate from "@/components/drinks/PintDate";
import type { AreaLanding } from "@/lib/areaLanding";
import { pintObservationTime } from "@/lib/comparablePint.mjs";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import type { DrinkBrandAreaLanding } from "@/lib/drinkBrandAreaLanding";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { nearbyAreaSuffix, pricedLandingCountLabel } from "@/lib/pricedLanding";
import { formatPrice } from "@/lib/venues";

type Landing = AreaLanding | DrinkBrandAreaLanding;

// The map can open a different selection. Only the first ranked row owns this price.
function firstPint(landing: Landing) {
  const row = landing.rows[0];
  return {
    from: `From ${formatPrice(row.priceGbp)}`,
    detail: `for ${formatDrinkTagName(row.pintName)} at ${row.venueName}${nearbyAreaSuffix(row)}`,
  };
}

export function areaPintDescription(landing: Landing) {
  const { from, detail } = firstPint(landing);
  const read = pintObservationTime(landing.rows[0].observedAt);
  const date = read === null ? "" : ` Listed on ${formatObservedDate(new Date(read))}.`;
  const area = landing.rows[0].nearbyArea ? "" : ` around ${landing.areaName}`;
  const count = pricedLandingCountLabel(landing.totalPricedVenues, landing.rows.length);
  return `${from} ${detail}.${date} ${count} with listed prices${area}.`;
}

export default function AreaPintAnswer({ landing }: { landing: Landing }) {
  const { from, detail } = firstPint(landing);
  const drinks = "brandLabel" in landing ? `${landing.brandLabel} pints` : "pint prices";
  return (
    <>
      <p className="drinkBrandDirectory__from">
        <strong>{from}</strong>{" "}{detail}
      </p>
      <p className="drinkBrandDirectory__summary">
        <PintDate value={landing.rows[0].observedAt} />{" "}
        {landing.totalPricedVenues} pubs with listed {drinks}.
      </p>
    </>
  );
}

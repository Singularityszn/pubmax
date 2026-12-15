import type { AreaLanding } from "@/lib/areaLanding";
import type { DrinkBrandAreaLanding } from "@/lib/drinkBrandAreaLanding";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { formatPrice } from "@/lib/venues";

type Landing = AreaLanding | DrinkBrandAreaLanding;

// The map can open a different selection. Only the first ranked row owns this price.
function firstPint(landing: Landing) {
  const row = landing.rows[0];
  const nearby = row.nearbyArea ? `, near ${row.nearbyArea}` : "";
  return {
    from: `From ${formatPrice(row.priceGbp)}`,
    detail: `for ${formatDrinkTagName(row.pintName)} at ${row.venueName}${nearby}`,
  };
}

export function areaPintDescription(landing: Landing) {
  const { from, detail } = firstPint(landing);
  const area = landing.rows[0].nearbyArea ? "" : ` around ${landing.areaName}`;
  return `${from} ${detail}. Compare listed pint prices at ${landing.totalPricedVenues} pubs${area}.`;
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
        {landing.totalPricedVenues} pubs with listed {drinks}.
      </p>
    </>
  );
}

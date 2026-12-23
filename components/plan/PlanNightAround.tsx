import { useMemo } from "react";

import type { DraftStop } from "@/components/plan/PlanComposer";
import { planStopPrice } from "@/components/plan/planStopPrice";
import type { PlanStopListProps } from "@/components/plan/PlanStopList";
import { stopZoneEstimate, usePlanPriceAbsence } from "@/components/plan/usePlanPriceAbsence";
import PriceBadge, { PintPriceBadge } from "@/components/PriceBadge";
import { Button } from "@/components/ui/button";
import { haversineKm } from "@/lib/haversine";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import { legMinutes } from "@/lib/routeLegs";

import "./planNightAround.css";

/** One pub is not a night yet. This offers two more a short walk away, in one tap. */
export default function PlanNightAround({ first, pubs, allowPintPrices, zoneIndex = null, onAdd }: {
  first: PlanVenueOption;
  pubs: readonly PlanVenueOption[];
  allowPintPrices: boolean;
  zoneIndex?: PlanStopListProps["zoneIndex"];
  onAdd: (pubs: readonly PlanVenueOption[]) => void;
}) {
  const route = [first, ...pubs];
  // Priced as the stops they become, so a tap never changes a figure.
  const stops = useMemo(() => pubs.map((pub, key): DraftStop => ({ key, venueId: pub.id, venueName: pub.name, alternatives: [] })), [pubs]);
  const { publicPriceAbsent } = usePlanPriceAbsence(stops, pubs, zoneIndex, 0);
  return (
    <section className="planNightAround" aria-labelledby="plan-night-around-title" data-night-around="">
      <h2 id="plan-night-around-title">Make it a night</h2>
      <ol>
        {pubs.map((pub, index) => {
          const from = route[index]!;
          const minutes = legMinutes(haversineKm([from.lng!, from.lat!], [pub.lng!, pub.lat!]));
          const stop = stops[index]!;
          const price = planStopPrice(stop, pub, publicPriceAbsent.has(pub.id) ? stopZoneEstimate(stop, pub, zoneIndex) : null, allowPintPrices);
          return (
            <li key={pub.id}>
              <span>
                <strong>{pub.name}</strong>
                <small>About {minutes} min walk from {from.name}</small>
              </span>
              {!price ? null : pub.listedPint
                ? <PintPriceBadge priceGbp={price.pence / 100} venueId={pub.id} place={pub} label={price.text} size="compact" />
                : <PriceBadge variant="current" size="compact">{price.text}</PriceBadge>}
            </li>
          );
        })}
      </ol>
      <Button type="button" variant="secondary" shape="pill" onClick={() => onAdd(pubs)}>Add both pubs</Button>
    </section>
  );
}

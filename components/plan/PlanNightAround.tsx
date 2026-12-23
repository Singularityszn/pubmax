import { Button } from "@/components/ui/button";
import { formatPence } from "@/lib/formatGbp";
import { haversineKm } from "@/lib/haversine";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import { legMinutes } from "@/lib/routeLegs";

import "./planNightAround.css";

/** One pub is not a night yet. This offers two more a short walk away, in one tap. */
export default function PlanNightAround({ first, pubs, allowPintPrices, onAdd }: {
  first: PlanVenueOption;
  pubs: readonly PlanVenueOption[];
  allowPintPrices: boolean;
  onAdd: (pubs: readonly PlanVenueOption[]) => void;
}) {
  const route = [first, ...pubs];
  return (
    <section className="planNightAround" aria-labelledby="plan-night-around-title" data-night-around="">
      <h2 id="plan-night-around-title">Make it a night</h2>
      <ol>
        {pubs.map((pub, index) => {
          const from = route[index]!;
          const minutes = legMinutes(haversineKm([from.lng!, from.lat!], [pub.lng!, pub.lat!]));
          return (
            <li key={pub.id}>
              <span>
                <strong>{pub.name}</strong>
                <small>About {minutes} min walk from {from.name}</small>
              </span>
              {allowPintPrices && pub.listedPint ? <b>{formatPence(pub.listedPint.pence)}</b> : null}
            </li>
          );
        })}
      </ol>
      <Button type="button" variant="secondary" shape="pill" onClick={() => onAdd(pubs)}>Add both pubs</Button>
    </section>
  );
}

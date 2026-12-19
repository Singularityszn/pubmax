import type { Route } from "next";

import PriceBadge from "@/components/PriceBadge";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { formatPence } from "@/lib/formatGbp";
import type { loadLondonDrinkExamples } from "@/lib/londonDrinkExamples.server";
import { pubDrinkAnchor } from "@/lib/pubDrinkAnchor.server";

type Props = { rows: Awaited<ReturnType<typeof loadLondonDrinkExamples>> };

export default function LondonDrinkExamples({ rows }: Props) {
  if (!rows.length) return null;
  return (
    <section id="cheap-drinks" className="boroughSection" aria-labelledby="london-drinks-heading">
      <h2 className="listingSectionTitle" id="london-drinks-heading">Cheap drinks in London</h2>
      <p className="boroughPubsNote">A few examples from London pubs. Pick a pub to see its other prices.</p>
      <RowList className="boroughRows listingRead">
        {rows.map(({ label, venueId, pub, borough, drink, servingSize, pricePence }) => (
          <RowListItem
            key={label}
            className="boroughRow"
            reloadDocument
            href={`/pubs/${encodeURIComponent(venueId)}#${pubDrinkAnchor(drink, servingSize, formatPence(pricePence))}` as Route}
            title={`${label} at ${pub}`}
            meta={[drink === label ? null : drink, servingSize, borough].filter(Boolean).join(" · ")}
            trailing={<PriceBadge>{formatPence(pricePence)}</PriceBadge>}
          />
        ))}
      </RowList>
    </section>
  );
}

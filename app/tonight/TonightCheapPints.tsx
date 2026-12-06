import { PintPriceBadge } from "@/components/PriceBadge";
import { RowList, RowListItem } from "@/components/ui/row-list";
import {
  TONIGHT_CHEAP_PINTS_TITLE,
  tonightCheapPintChainLabel,
  tonightCheapPintHref,
  type TonightCheapPint,
} from "@/lib/tonightCheapPints";

/** The cheapest listed pints in London, numbered, each a door to its pub. */
export default function TonightCheapPints({ rows = [] }: { rows?: readonly TonightCheapPint[] }) {
  if (rows.length === 0) return null;
  return (
    <section className="tonightCheapPints tonightSection" aria-labelledby="tonight-cheap-pints-title" data-testid="tonight-cheap-pints">
      <h2 className="tonightSectionTitle" id="tonight-cheap-pints-title">{TONIGHT_CHEAP_PINTS_TITLE}</h2>
      <RowList className="tonightNumberedList" label={TONIGHT_CHEAP_PINTS_TITLE}>
        {rows.map((row, index) => (
          <RowListItem
            key={row.venueId}
            className="tonightCheapPintsRow"
            href={tonightCheapPintHref(row)}
            lead={<span className="tonightRank">{index + 1}</span>}
            title={row.name}
            meta={<>{row.borough}{row.chain ? <> · <span data-chain={row.chain}>{tonightCheapPintChainLabel(row.chain)}</span></> : null}</>}
            trailing={<PintPriceBadge priceGbp={row.priceGbp} venueId={row.venueId} />}
          />
        ))}
      </RowList>
    </section>
  );
}

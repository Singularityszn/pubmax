import "server-only";

import { currencyForVenueId, formatPinPriceLabel } from "@/lib/formatGbp";
import { OG_CACHE_HEADERS } from "@/lib/ogBrand";
import { clampOgText } from "@/lib/ogCardText";
import type { PricedLandingRow } from "@/lib/pricedLanding";
import { CardHeading, CardKicker, CardWords, NIGHT, shareCard } from "@/lib/shareCard";

type CardLanding = { totalPricedVenues: number; rows: readonly PricedLandingRow[] };

function headingSize(title: string) {
  const longestWord = Math.max(...title.split(" ").map((word) => word.length));
  if (title.length <= 32 && longestWord <= 11) return 76;
  if (title.length <= 56) return 62;
  return 46;
}

/** The share picture of a priced landing page: its title and the first pubs that the page lists. */
export function pricedLandingCard(title: string, { totalPricedVenues, rows }: CardLanding) {
  return shareCard(
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flex: 1, paddingTop: 20 }}>
      <div style={{ display: "flex", flexDirection: "column", width: 500 }}>
        <CardKicker>{`${totalPricedVenues} pubs compared`}</CardKicker>
        <CardHeading size={headingSize(title)}>{title}</CardHeading>
      </div>
      <div style={{ display: "flex", flexDirection: "column", width: 520, padding: "6px 34px", borderRadius: 32, background: NIGHT.raised, border: `1px solid ${NIGHT.line}` }}>
        {rows.slice(0, 3).map((row, index) => (
          <div key={row.venueId} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "26px 0", borderTop: index ? `1px solid ${NIGHT.line}` : "none" }}>
            <div style={{ display: "flex", width: 275 }}>
              <CardWords size={31}>{clampOgText(row.venueName, 32, "")}</CardWords>
            </div>
            <div style={{ display: "flex", color: NIGHT.mint, fontSize: index ? 48 : 64, fontWeight: 700, letterSpacing: -2.5 }}>
              {formatPinPriceLabel(row.priceGbp, currencyForVenueId(row.venueId))}
            </div>
          </div>
        ))}
      </div>
    </div>,
    OG_CACHE_HEADERS,
  );
}

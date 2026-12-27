import { sharePicture } from "@/lib/sharePicture.server";
import { notFound } from "next/navigation";

import { loadDrinkBrandPlaceLanding } from "@/lib/drinkBrandPlaceLanding.server";
import { formatPence } from "@/lib/formatGbp";
import { CardShell, OG, OG_CACHE_HEADERS, OG_SIZE, Wordmark, loadOgFonts, priceStamp } from "@/lib/ogBrand";
import { clampOgText } from "@/lib/ogCardText";
import { streetRoundFor } from "@/lib/streetRound.server";
import { streetRoundCopy } from "@/lib/streetRoundCopy";

export const runtime = "nodejs";
export const alt = "Listed pint prices at London pubs on PUBMAXX";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ slug: string; brand: string }> }) {
  const { slug, brand } = await params;
  const landing = await loadDrinkBrandPlaceLanding("borough", slug, brand);
  if (!landing) notFound();
  const round = await streetRoundFor(landing);
  const copy = round && streetRoundCopy(round);
  const first = landing.rows[0];
  const place = round?.street ?? landing.areaName;
  const subject = round ? `${round.quantity} pints of ${round.drinkLabel}` : `Cheapest listed ${landing.brandLabel} pint`;
  const prices = round
    ? round.venues.map((pub) => ({ name: pub.name, total: formatPence(pub.totalPence) }))
    : [{ name: first.venueName, total: priceStamp(first.priceGbp) }];

  return sharePicture(
    <CardShell>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <Wordmark />
        <div style={{ display: "flex", fontSize: 30, color: OG.inkSoft }}>
          {clampOgText(subject, 40)}
        </div>
      </div>
      <div style={{ display: "flex", fontSize: place.length > 22 ? 60 : 76, fontWeight: 700, color: OG.ink, letterSpacing: -2 }}>
        {clampOgText(place, 30)}
      </div>
      <div style={{ display: "flex", width: "100%" }}>
        {prices.map(({ name, total }, index) => (
          <div key={index} style={{ display: "flex", flexDirection: "column", width: round ? "50%" : "100%",
            borderTop: `2px solid ${OG.line}`, paddingTop: 22 }}>
            <div style={{ display: "flex", color: OG.inkSoft, fontSize: 34 }}>
              {clampOgText(name, round ? 25 : 48, "", { collapseWhitespace: true })}
            </div>
            <div style={{ display: "flex", color: OG.coral, fontSize: 108, fontWeight: 700, letterSpacing: -5 }}>
              {total}
            </div>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 26, color: OG.inkSoft }}>
        <div style={{ display: "flex" }}>{copy?.difference ?? `${landing.totalPricedVenues} pubs with listed prices`}</div>
        <div style={{ display: "flex" }}>{copy ? `Listed ${copy.period}` : "pubmaxxing.com"}</div>
      </div>
    </CardShell>,
    { ...size, fonts: loadOgFonts(), headers: OG_CACHE_HEADERS },
  );
}

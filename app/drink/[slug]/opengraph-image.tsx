import { sharePicture } from "@/lib/sharePicture.server";
import { notFound } from "next/navigation";

import { loadDrinkBrandLanding } from "@/lib/drinkBrandLanding.server";
import { loadDrinkCategoryLanding } from "@/lib/drinkCategoryLanding.server";
import {
  CardShell,
  OG,
  OG_CACHE_HEADERS,
  OG_SIZE,
  Wordmark,
  loadOgFonts,
  priceStamp,
} from "@/lib/ogBrand";
import { clampOgText } from "@/lib/ogCardText";

export const runtime = "nodejs";
export const alt = "London drink prices. PUBMAXX";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const category = await loadDrinkCategoryLanding(slug);
  const landing = category ? null : await loadDrinkBrandLanding(slug);
  const card = category
    ? { kicker: "Drink prices", subject: category.page.serving, rows: category.rows, total: category.totalPricedVenues, slug: category.page.slug }
    : landing
      ? { kicker: "Pint prices", subject: `${landing.brandLabel} pints`, rows: landing.rows, total: landing.totalPricedVenues, slug: landing.slug }
      : notFound();

  const subject = clampOgText(card.subject, 30, "", {
    collapseWhitespace: true,
    collapseBeforeFilter: true,
  });
  const cheapest = priceStamp(card.rows[0].priceGbp);
  const pricedVenueCount = card.total;
  const route = `/drink/${encodeURIComponent(card.slug)}`;

  return sharePicture(
    <CardShell>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          width: "100%",
        }}
      >
        <Wordmark />
        <div
          style={{
            display: "flex",
            color: OG.coral,
            fontSize: 22,
            fontWeight: 700,
            letterSpacing: 4,
            textTransform: "uppercase",
          }}
        >
          {card.kicker}
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column" }}>
        <div
          style={{
            display: "flex",
            color: OG.muted,
            fontSize: 26,
            fontWeight: 500,
            letterSpacing: 6,
            textTransform: "uppercase",
            marginBottom: 14,
          }}
        >
          Cheapest listed {subject} in London
        </div>
        <div
          style={{
            display: "flex",
            color: OG.coral,
            fontSize: 166,
            fontWeight: 700,
            letterSpacing: -5,
            lineHeight: 0.9,
          }}
        >
          {cheapest}
        </div>
        <div
          style={{
            display: "flex",
            color: OG.inkSoft,
            fontSize: 32,
            marginTop: 26,
          }}
        >
          {pricedVenueCount} priced pubs
        </div>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          width: "100%",
          color: OG.muted,
          fontSize: 22,
        }}
      >

        <div style={{ display: "flex", color: OG.inkSoft }}>{`pubmaxxing.com${route}`}</div>
      </div>
    </CardShell>,
    { ...size, fonts: loadOgFonts(), headers: OG_CACHE_HEADERS },
  );
}

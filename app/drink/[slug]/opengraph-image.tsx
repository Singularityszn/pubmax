import { sharePicture } from "@/lib/sharePicture.server";
import { notFound } from "next/navigation";

import { loadDrinkBrandLanding } from "@/lib/drinkBrandLanding.server";
import { loadDrinkCategoryLanding } from "@/lib/drinkCategoryLanding.server";
import { GUINNESS_ZERO_SLUG } from "@/lib/guinnessZero";
import { loadGuinnessZeroLanding } from "@/lib/guinnessZero.server";
import {
  CardShell,
  OG,
  OG_CACHE_HEADERS,
  OG_HEADING_FONT,
  OG_SIZE,
  Wordmark,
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
  const zero = slug === GUINNESS_ZERO_SLUG ? await loadGuinnessZeroLanding() : null;
  const landing = category || zero ? null : await loadDrinkBrandLanding(slug);
  const card = zero?.cans.rows.length
    ? { kicker: "Drink prices", subject: "can of Guinness 0.0", place: "the UK", rows: zero.cans.rows, total: zero.cans.total, slug }
    : category
    ? { kicker: "Drink prices", subject: category.page.serving, place: "London", rows: category.rows, total: category.totalPricedVenues, slug: category.page.slug }
    : landing
      ? { kicker: "Pint prices", subject: `${landing.brandLabel} pints`, place: "London", rows: landing.rows, total: landing.totalPricedVenues, slug: landing.slug }
      : notFound();

  const subject = clampOgText(card.subject, 30, "", {
    collapseWhitespace: true,
    collapseBeforeFilter: true,
  });
  const cheapest = priceStamp(card.rows[0]!.priceGbp);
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
            fontFamily: OG_HEADING_FONT,
            fontSize: 26,
            fontWeight: 700,
            letterSpacing: 6,
            textTransform: "uppercase",
            marginBottom: 14,
          }}
        >
          Cheapest {subject} in {card.place}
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
    { ...size, headers: OG_CACHE_HEADERS },
  );
}

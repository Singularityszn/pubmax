import { ImageResponse } from "next/og";

import { ogCardRateLimitedResponse } from "@/lib/ogCardRateLimit";
import {
  CardShell,
  OG,
  OG_SIZE,
  Wordmark,
  loadOgFonts,
  priceStamp,
} from "@/lib/ogBrand";
import { clampOgText } from "@/lib/ogCardText";

import { readPintCard } from "@/lib/pintShare.server";

// The pint share card: the preview behind "Share this pint" (lib/pintShare.ts).
// One pub, its listed pint and its area. A route rather
// than an `opengraph-image` file because the card belongs to a `/map` query
// (`?sel=<id>&card=pint`) and an opengraph-image cannot read searchParams.
//
// The query names the pub and nothing else. The figure is the one that the map
// and the pub page show (`readPintCard`). A pub with only an estimate, or with
// no price, is drawn with NO figure. An unknown id draws the plain map poster.
//
// runtime = "nodejs": the venue packs and the Space Grotesk fonts are read
// from the filesystem.

export const runtime = "nodejs";

const VENUE_PARAM = "venue";

// A person can log a new price without a deploy, so the edge keeps a card for
// two hours at most.
const CACHE_HEADERS = { "cache-control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=3600" };

export async function GET(request: Request) {
  const limited = await ogCardRateLimitedResponse(request, "og-pint-card");
  if (limited) return limited;

  const raw = clampOgText(new URL(request.url).searchParams.get(VENUE_PARAM), 96, "", {
    collapseWhitespace: true,
  });
  const { venue, priceGbp } = raw ? await readPintCard(raw) : { venue: null, priceGbp: null };

  const name = clampOgText(venue?.name, 40, "Find a pub", {
    collapseWhitespace: true,
    collapseBeforeFilter: true,
  });
  const area = clampOgText(venue?.area, 32, "", {
    collapseWhitespace: true,
    collapseBeforeFilter: true,
  });
  const figure = priceGbp === null ? null : priceStamp(priceGbp);
  const showFigure = Boolean(figure);
  const nameSize = name.length > 26 ? 58 : name.length > 18 ? 70 : 84;

  return new ImageResponse(
    (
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
            {showFigure ? "Listed pint" : "Pub map"}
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
            {area}
          </div>
          <div
            style={{
              display: "flex",
              fontSize: nameSize,
              fontWeight: 700,
              letterSpacing: -1,
              lineHeight: 1.0,
              color: OG.ink,
            }}
          >
            {name}
          </div>

          {showFigure ? (
            <div style={{ display: "flex", flexDirection: "column", marginTop: 28 }}>
              <div style={{ display: "flex", alignItems: "flex-end" }}>
                <div
                  style={{
                    display: "flex",
                    fontSize: 160,
                    fontWeight: 700,
                    lineHeight: 0.9,
                    letterSpacing: -4,
                    color: OG.coral,
                  }}
                >
                  {figure}
                </div>
                <div
                  style={{
                    display: "flex",
                    fontSize: 40,
                    fontWeight: 700,
                    color: OG.inkSoft,
                    marginLeft: 20,
                    marginBottom: 12,
                  }}
                >
                  a pint
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              color: OG.coral,
              fontSize: 26,
              fontWeight: 700,
              letterSpacing: 1,
            }}
          >
            <div
              style={{
                width: 44,
                height: 2,
                background: OG.coral,
                marginRight: 16,
              }}
            />
            pubmaxxing.com
          </div>
        </div>
      </CardShell>
    ),
    { ...OG_SIZE, fonts: loadOgFonts(), headers: CACHE_HEADERS },
  );
}

import { ogCardRateLimitedResponse } from "@/lib/ogCardRateLimit";
import { priceStamp } from "@/lib/ogBrand";
import { clampOgText } from "@/lib/ogCardText";

import { readPintCard } from "@/lib/pintShare.server";
import { CardHeading, CardKicker, NIGHT, PricePin, shareCard } from "@/lib/shareCard";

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
// A failed read still draws a picture, but the next request must read again.
const FAILED_HEADERS = { "cache-control": "no-store" };

// Cache only the rendered pixels. Each request still checks its budget and reads
// the current public price. Keep at most 6 MiB of PNGs per warm instance.
const posters = new Map<string, ArrayBuffer>();
const MAX_POSTERS = 24;
const MAX_POSTER_BYTES = 256 * 1024;

export async function GET(request: Request) {
  const limited = await ogCardRateLimitedResponse(request, "og-pint-card");
  if (limited) return limited;

  const raw = clampOgText(new URL(request.url).searchParams.get(VENUE_PARAM), 96, "", {
    collapseWhitespace: true,
  });
  const { venue, priceGbp, failed } = raw ? await readPintCard(raw) : { venue: null, priceGbp: null, failed: false };

  const name = clampOgText(venue?.name, 40, "Find a pub", {
    collapseWhitespace: true,
    collapseBeforeFilter: true,
  });
  const area = clampOgText(venue?.area, 32, "", {
    collapseWhitespace: true,
    collapseBeforeFilter: true,
  });
  const figure = priceGbp === null ? null : priceStamp(priceGbp);
  const nameSize = name.length > 26 ? 72 : name.length > 16 ? 80 : 112;

  const key = JSON.stringify([name, area, figure]);
  const cached = !failed && posters.get(key);
  if (cached) return new Response(cached, { headers: { ...CACHE_HEADERS, "content-type": "image/png" } });

  const response = await shareCard(
    <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", flex: 1, width: 960, paddingTop: 24 }}>
      {area ? <CardKicker>{area}</CardKicker> : null}
      <CardHeading size={nameSize}>{name}</CardHeading>
      {figure ? (
        <div style={{ display: "flex", alignItems: "center", marginTop: 34 }}>
          <PricePin>{figure}</PricePin>
          <div style={{ display: "flex", marginLeft: 26, color: NIGHT.cream, fontSize: 44, fontWeight: 700, letterSpacing: -1 }}>a pint</div>
        </div>
      ) : null}
    </div>,
    failed ? FAILED_HEADERS : CACHE_HEADERS,
  );
  if (failed || !response.ok) return response;
  const png = await response.arrayBuffer();
  if (png.byteLength > 0 && png.byteLength <= MAX_POSTER_BYTES) {
    if (posters.size >= MAX_POSTERS && !posters.has(key)) posters.delete(posters.keys().next().value!);
    posters.set(key, png);
  }
  return new Response(png, { headers: response.headers });
}

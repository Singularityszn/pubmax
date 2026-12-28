import { sharePicture } from "@/lib/sharePicture.server";

import { buildLeagueTable, indexSummary } from "@/lib/pintIndex";
import { pintIndexMonthLabel } from "@/lib/pintIndexArchive";
import { loadArchivedPintIndexMonth } from "@/lib/pintIndexSnapshot.server";
import { CardShell, OG, OG_CACHE_HEADERS, OG_SIZE, Wordmark, loadOgFonts } from "@/lib/ogBrand";
import { PintIndexDotLegend, PintIndexDotMap } from "@/lib/pintIndexDotMap";
import { formatPrice } from "@/lib/venues";

// The card a dated edition shares as. It names the MONTH, because the whole
// point of the edition is that the figures belong to a window and stay there.

export const runtime = "nodejs";
export const alt = "A dated edition of The London Pint Index · PUBMAXX";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ month: string }> }) {
  const { month } = await params;
  const edition = await loadArchivedPintIndexMonth(month);
  // An unpublished month has no card, the same way it has no page and no CSV.
  // Rendering one would answer 200 for any segment and print it back.
  if (!edition) return new Response(null, { status: 404 });
  const label = pintIndexMonthLabel(month);
  const { averageGbp, pubCount, boroughCount } = indexSummary(buildLeagueTable(edition));

  return sharePicture(
    <CardShell>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
        <Wordmark />
        <div style={{ display: "flex", color: OG.coral, fontSize: 22, fontWeight: 700, letterSpacing: 4, textTransform: "uppercase" }}>{label}</div>
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
        <div style={{ display: "flex", flexDirection: "column", maxWidth: 560 }}>
          <div style={{ display: "flex", color: OG.muted, fontSize: 25, fontWeight: 600, letterSpacing: 5, textTransform: "uppercase", marginBottom: 18 }}>The London Pint Index</div>
          <div style={{ display: "flex", color: OG.ink, fontSize: 64, fontWeight: 700, lineHeight: 1.04, letterSpacing: -2 }}>
            {averageGbp === null ? "No recorded pint price" : `${formatPrice(averageGbp)} a pint on average`}
          </div>
          <div style={{ display: "flex", color: OG.inkSoft, fontSize: 26, lineHeight: 1.35, marginTop: 24 }}>
            {averageGbp === null
              ? "No prices met the rules for this month."
              : `${pubCount} ${pubCount === 1 ? "venue" : "venues"} in ${boroughCount} London ${boroughCount === 1 ? "borough" : "boroughs"}. One dated price per venue.`}
          </div>
        </div>
        <PintIndexDotMap snapshot={edition} />
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
        <div style={{ display: "flex", color: OG.muted, fontSize: 21 }}>pubmaxxing.com/pint-index/{month}</div>
        <PintIndexDotLegend />
      </div>
    </CardShell>,
    { ...size, fonts: loadOgFonts(), headers: OG_CACHE_HEADERS },
  );
}

import { sharePicture } from "@/lib/sharePicture.server";

import { loadPublicPintIndexSnapshot } from "@/lib/pintIndexSnapshot.server";
import { CardShell, OG, OG_CACHE_HEADERS, OG_SIZE, Wordmark, OG_HEADING_FONT } from "@/lib/ogBrand";
import { PintIndexDotLegend, PintIndexDotMap } from "@/lib/pintIndexDotMap";

export const runtime = "nodejs";
export const alt = "The London Pint Index public data status · PUBMAXX";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  const snapshot = await loadPublicPintIndexSnapshot();
  const count = snapshot?.observations.length ?? 0;
  return sharePicture(
    <CardShell>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
        <Wordmark />
        <div style={{ display: "flex", color: OG.coral, fontSize: 22, fontWeight: 700, letterSpacing: 4, textTransform: "uppercase" }}>Public data</div>
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
        <div style={{ display: "flex", flexDirection: "column", maxWidth: 560 }}>
          <div style={{ display: "flex", color: OG.muted, fontSize: 25, fontWeight: 700, letterSpacing: 5, textTransform: "uppercase", marginBottom: 18 }}>The London Pint Index</div>
          <div style={{ display: "flex", color: OG.ink, fontFamily: OG_HEADING_FONT, fontSize: 64, fontWeight: 700, lineHeight: 1.04, letterSpacing: -2 }}>
            {count > 0 ? `${count} citable prices` : "Coming soon"}
          </div>
          <div style={{ display: "flex", color: OG.inkSoft, fontSize: 26, lineHeight: 1.35, marginTop: 24 }}>
            Explore pint prices across London.
          </div>
        </div>
        <PintIndexDotMap snapshot={snapshot} />
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
        <div style={{ display: "flex", color: OG.muted, fontSize: 21 }}>pubmaxxing.com/pint-index</div>
        <PintIndexDotLegend />
      </div>
    </CardShell>,
    { ...size, headers: OG_CACHE_HEADERS },
  );
}

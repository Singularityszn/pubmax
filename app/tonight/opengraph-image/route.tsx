import { OG_BODY_FONT, OG_HEADING_FONT } from "@/lib/ogBrand";
import { sharePicture } from "@/lib/sharePicture.server";

export const runtime = "nodejs";

export function GET() {
  return sharePicture(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "64px 72px", background: "#12100c", color: "#ece3d2", fontFamily: OG_BODY_FONT }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ fontFamily: OG_HEADING_FONT, fontSize: 26, letterSpacing: 6, color: "#d3a44a", fontWeight: 700 }}>PUBMAXX</div>
          <div style={{ fontSize: 82, fontFamily: OG_HEADING_FONT, fontWeight: 700 }}>Vibes in London</div>
        </div>
        <div style={{ fontSize: 36, color: "#a99f8b" }}>Plan a night with your friends.</div>
      </div>
    ),
    { width: 1200, height: 630, headers: { "cache-control": "public, max-age=0, s-maxage=300" } },
  );
}

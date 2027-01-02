import { vesselArtwork } from "@/components/brand/VesselGlyph";
import { CardShell, OG, OG_SIZE, Wordmark, OG_HEADING_FONT } from "@/lib/ogBrand";
import { sharePicture } from "@/lib/sharePicture.server";

// One picture for every Round, drawn at build. The code opens the Round, so the picture never reads it.
export const runtime = "nodejs";
export const dynamic = "force-static";

const PINT = `data:image/svg+xml;base64,${Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 100 100"><rect width="100" height="100" fill="#EC5677"/>${vesselArtwork("beer", true)}</svg>`,
).toString("base64")}`;

export function GET() {
  return sharePicture(
    <CardShell>
      <Wordmark />
      <div style={{ display: "flex", alignItems: "center", gap: 44 }}>
        <img src={PINT} alt="" width={300} height={300} style={{ width: 300, height: 300, borderRadius: 24 }} />
        <div style={{ display: "flex", flex: 1, fontFamily: OG_HEADING_FONT, fontSize: 76, fontWeight: 700, lineHeight: 1.05, color: OG.ink }}>
          You’re invited to a Round
        </div>
      </div>
      <div style={{ display: "flex", color: OG.muted, fontSize: 24 }}>pubmaxxing.com</div>
    </CardShell>,
    { ...OG_SIZE },
  );
}

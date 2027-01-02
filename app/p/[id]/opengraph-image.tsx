import { sharePicture } from "@/lib/sharePicture.server";

import { getPintDropById } from "@/lib/pintDropLookup";
import { CrossingMark, OG, OG_CACHE_HEADERS, OG_BODY_FONT, OG_HEADING_FONT } from "@/lib/ogBrand";
import { OgPintReceipt, OgVerifiedContributorMark } from "@/lib/ogPintReceipt";
import { buildPintReceipt } from "@/lib/pintReceipt";

export const runtime = "nodejs";
export const alt = "A price on PUBMAXX";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const drop = await getPintDropById(id, undefined, true).catch(() => null);
  const receipt = drop ? buildPintReceipt(drop) : null;

  return sharePicture(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          position: "relative",
          background: `linear-gradient(160deg, ${OG.panel} 0%, ${OG.inkDeep} 100%)`,
          color: OG.ink,
          fontFamily: OG_BODY_FONT,
        }}
      >
        {/* The till's slot the receipt feeds out of. */}
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 64,
            width: 600,
            height: 14,
            background: OG.inkDeep,
            borderBottom: `2px solid ${OG.line}`,
            display: "flex",
          }}
        />
        {drop?.menuPrices ? (
          <div style={{ display: "flex", flexDirection: "column", width: 520, padding: 50, marginLeft: 96,
            alignSelf: "center", background: OG.panel, color: OG.ink, fontSize: 42 }}>
            <div style={{ display: "flex", fontSize: 32 }}>Drinks menu</div>
            <div style={{ display: "flex", fontFamily: OG_HEADING_FONT, fontWeight: 700, marginTop: 20 }}>{drop.venueName}</div>
            <div style={{ display: "flex", fontSize: 24, marginTop: 20 }}>{receipt?.drinker}</div>
            {drop.verifiedContributor ? <OgVerifiedContributorMark /> : null}
            <div style={{ display: "flex", marginTop: 32 }}>{drop.menuPrices.length} prices</div>
          </div>
        ) : <OgPintReceipt receipt={receipt} verifiedContributor={drop?.verifiedContributor} top={-30} left={96} />}

        <div
          style={{
            position: "absolute",
            top: 70,
            right: 80,
            bottom: 64,
            width: 420,
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: 26, color: OG.muted }}>
              {drop?.menuPrices ? "Drinks menu" : "Price"}
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              <div
                style={{
                  width: 52,
                  height: 52,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 12,
                  background: OG.coral,
                }}
              >
                <CrossingMark ink={OG.inkDeep} size={34} />
              </div>
              <div style={{ display: "flex", fontSize: 30, fontWeight: 700 }}>pubmaxxing.com</div>
            </div>
          </div>
        </div>
      </div>
    ),
    { ...size, headers: OG_CACHE_HEADERS },
  );
}

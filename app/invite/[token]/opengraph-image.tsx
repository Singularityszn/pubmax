import { ImageResponse } from "next/og";
import { headers } from "next/headers";
import { planStateResult, resolvePlanIdByInviteToken } from "@/lib/planStore";
import { readPlanShortlist } from "@/lib/planShortlistStore";
import { buildPlanInviteLinkPreview } from "@/lib/planInvitePreview.server";
import { readPlanCoverBytes } from "@/lib/planCoverStore";
import { CardShell, OG, OG_SIZE, Wordmark, loadOgFonts } from "@/lib/ogBrand";
import { vesselArtwork } from "@/components/brand/VesselGlyph";
import { PLAN_COVER_PRESETS } from "@/lib/planCoverPresets";
import { siteOrigin } from "@/lib/siteUrl";
import { proxiedVenueImageUrl } from "@/lib/venueImages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const alt = "You're invited on PUBMAXX";
export const size = OG_SIZE;
export const contentType = "image/png";

async function loadCard(token: string) {
  try {
    const lookup = await resolvePlanIdByInviteToken(token);
    if (!lookup.ok || !lookup.planId) return null;
    if ((await readPlanShortlist(lookup.planId)).status !== "missing") return null;
    const result = await planStateResult(lookup.planId);
    if (!result.ok || !result.plan) return null;
    const [preview, cover] = await Promise.all([
      buildPlanInviteLinkPreview(result.plan),
      readPlanCoverBytes(lookup.planId, { inviteToken: token }),
    ]);
    let coverSrc = cover.ok ? `data:image/jpeg;base64,${cover.bytes.toString("base64")}` : null;
    if (!coverSrc && preview.firstStopImageUrl) {
      const incoming = await headers();
      const host = incoming.get("x-forwarded-host") ?? incoming.get("host") ?? "localhost";
      const protocol = incoming.get("x-forwarded-proto") ?? "http";
      const origin = siteOrigin(`${protocol}://${host}`);
      const proxyPath = proxiedVenueImageUrl(preview.firstStopImageUrl);
      if (origin && proxyPath) {
        const photo = await fetch(new URL(proxyPath, origin), { cache: "no-store", signal: AbortSignal.timeout(8_000) }).catch(() => null);
        if (photo?.ok) {
          const type = photo.headers.get("content-type")?.split(";", 1)[0];
          if (type?.startsWith("image/")) coverSrc = `data:${type};base64,${Buffer.from(await photo.arrayBuffer()).toString("base64")}`;
        }
      }
    }
    if (!coverSrc) {
      const preset = PLAN_COVER_PRESETS[0];
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="600" viewBox="0 0 100 100"><rect width="100" height="100" fill="${preset.color}"/>${vesselArtwork(preset.kind, true)}</svg>`;
      coverSrc = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
    }
    return { preview, coverSrc };
  } catch { return null; }
}

export default async function Image({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const card = await loadCard(token);
  const preview = card?.preview;
  return new ImageResponse(
    <CardShell>
      <Wordmark />
      <div style={{ display: "flex", alignItems: "center", gap: 36 }}>
        {card?.coverSrc ? <img src={card.coverSrc} alt="" width={350} height={300} style={{ width: 350, height: 300, borderRadius: 24, objectFit: "cover" }} /> : null}
        <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
        <div style={{ display: "flex", fontSize: 54, fontWeight: 700, color: OG.ink }}>
          {preview?.metadataTitle ?? "You’re invited"}
        </div>
        {preview?.details ? (
          <div style={{ display: "flex", fontSize: 32, fontWeight: 700, color: OG.ink, marginTop: 16 }}>
            {preview.details}
          </div>
        ) : null}
        </div>
      </div>
      <div style={{ display: "flex", color: OG.muted, fontSize: 24 }}>pubmaxxing.com</div>
    </CardShell>,
    { ...size, fonts: loadOgFonts(), headers: { "cache-control": "private, no-store" } },
  );
}

import { ImageResponse } from "next/og";
import { planStateResult, resolvePlanIdByInviteToken } from "@/lib/planStore";
import { readPlanShortlist } from "@/lib/planShortlistStore";
import { buildPlanInviteLinkPreview } from "@/lib/planInvitePreview.server";
import { CardShell, OG, OG_SIZE, Wordmark, loadOgFonts } from "@/lib/ogBrand";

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
    return result.ok && result.plan ? await buildPlanInviteLinkPreview(result.plan) : null;
  } catch { return null; }
}

export default async function Image({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const preview = await loadCard(token);
  return new ImageResponse(
    <CardShell>
      <Wordmark />
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", fontSize: 54, fontWeight: 700, color: OG.ink }}>
          {preview?.title ?? "You’re invited"}
        </div>
        <div style={{ display: "flex", fontSize: 26, color: OG.muted, marginTop: 14 }}>
          {preview?.start ?? "A pub crawl planned on PUBMAXX."}
        </div>
        {preview?.details ? (
          <div style={{ display: "flex", fontSize: 28, color: OG.ink, marginTop: 16 }}>
            {preview.details}
          </div>
        ) : null}
      </div>
      <div style={{ display: "flex", color: OG.muted, fontSize: 24 }}>pubmaxxing.com</div>
    </CardShell>,
    { ...size, fonts: loadOgFonts(), headers: { "cache-control": "private, no-store" } },
  );
}

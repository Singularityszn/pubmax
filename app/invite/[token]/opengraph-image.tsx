import { sharePicture } from "@/lib/sharePicture.server";
import sharp from "sharp";
import { planStateResult, resolvePlanIdByInviteToken } from "@/lib/planStore";
import { readPlanShortlist } from "@/lib/planShortlistStore";
import { buildPlanInviteLinkPreview, CANCELLED_INVITE_TITLE } from "@/lib/planInvitePreview.server";
import { readPlanCoverBytes } from "@/lib/planCoverStore";
import { proxiedVenueImageUrlAtWidth } from "@/lib/venueImages";
import { CardShell, OG, OG_SIZE, Wordmark, OG_HEADING_FONT } from "@/lib/ogBrand";
import { vesselArtwork } from "@/components/brand/VesselGlyph";
import { PLAN_COVER_PRESETS } from "@/lib/planCoverPresets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const alt = "You're invited on PUBMAXX";
export const size = OG_SIZE;
export const contentType = "image/png";

const VENUE_IMAGE_TIMEOUT_MS = 4_000;
const MAX_VENUE_IMAGE_BYTES = 2 * 1024 * 1024;

function defaultCoverSrc(): string {
  const preset = PLAN_COVER_PRESETS[0];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="600" viewBox="0 0 100 100"><rect width="100" height="100" fill="${preset.color}"/>${vesselArtwork(preset.kind, true)}</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

async function readVenueCoverSrc(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://pubmaxxing.com";
    const proxyPath = proxiedVenueImageUrlAtWidth(url, 640);
    if (!proxyPath) return null;
    const response = await fetch(new URL(proxyPath, siteUrl), {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(VENUE_IMAGE_TIMEOUT_MS),
    });
    const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    if (!response.ok || contentType !== "image/webp") {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    const declaredLength = Number(response.headers.get("content-length") ?? 0);
    if (declaredLength > MAX_VENUE_IMAGE_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    const source = Buffer.from(await response.arrayBuffer());
    if (!source.length || source.length > MAX_VENUE_IMAGE_BYTES) return null;
    const metadata = await sharp(source).metadata();
    if (metadata.format !== "webp" || !metadata.width || metadata.width > 640 || !metadata.height) return null;
    const decodedJpeg = await sharp(source).jpeg({ quality: 80 }).toBuffer();
    if (!decodedJpeg.length || decodedJpeg.length > MAX_VENUE_IMAGE_BYTES) return null;
    return `data:image/jpeg;base64,${decodedJpeg.toString("base64")}`;
  } catch {
    return null;
  }
}

async function readHostCoverSrc(bytes: Buffer | null): Promise<string | null> {
  if (!bytes?.length) return null;
  try {
    const metadata = await sharp(bytes).metadata();
    if (metadata.format !== "jpeg") return null;
    const decodedJpeg = await sharp(bytes).jpeg({ quality: 90 }).toBuffer();
    return decodedJpeg.length ? `data:image/jpeg;base64,${decodedJpeg.toString("base64")}` : null;
  } catch {
    return null;
  }
}

async function loadCard(token: string) {
  const fallbackCover = defaultCoverSrc();
  const genericCard = { preview: null, coverSrc: fallbackCover, coverCredit: false };
  try {
    const lookup = await resolvePlanIdByInviteToken(token);
    if (!lookup.ok || !lookup.planId) return genericCard;
    const result = await planStateResult(lookup.planId);
    if (!result.ok || !result.plan) return genericCard;
    if (result.plan.plan.status === "abandoned") {
      return { ...genericCard, preview: { metadataTitle: CANCELLED_INVITE_TITLE, details: null } };
    }
    if ((await readPlanShortlist(lookup.planId)).status !== "missing") return genericCard;
    const [preview, cover] = await Promise.all([
      buildPlanInviteLinkPreview(result.plan),
      readPlanCoverBytes(lookup.planId, { inviteToken: token }).catch(() => null),
    ]);
    const hostCoverSrc = cover?.ok ? await readHostCoverSrc(cover.bytes) : null;
    const venueCoverSrc = hostCoverSrc ? null : await readVenueCoverSrc(preview.firstStopImageUrl ?? null);
    const coverSrc = hostCoverSrc ?? venueCoverSrc ?? fallbackCover;
    return { preview, coverSrc, coverCredit: !hostCoverSrc && Boolean(venueCoverSrc) };
  } catch {
    return genericCard;
  }
}

export default async function Image({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const card = await loadCard(token);
  const preview = card?.preview;
  return sharePicture(
    <CardShell>
      <Wordmark />
      <div style={{ display: "flex", alignItems: "center", gap: 36 }}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
          <img src={card.coverSrc} alt="" width={350} height={300} style={{ width: 350, height: 300, borderRadius: 24, objectFit: "cover" }} />
          {card.coverCredit ? <div style={{ display: "flex", color: OG.muted, fontSize: 20, marginTop: 8 }}>Photo: pub website</div> : null}
        </div>
        <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
        <div style={{ display: "flex", fontFamily: OG_HEADING_FONT, fontSize: 54, fontWeight: 700, color: OG.ink }}>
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
    { ...size, headers: { "cache-control": "private, no-store" } },
  );
}

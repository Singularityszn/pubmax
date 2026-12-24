import { buildVenueShareText } from "@/lib/shareArtifacts";
import { recordShare, shareNightObject } from "@/lib/shareSheet";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";

/** Opens the share sheet for one pub. Returns the line to show, or null when the sheet did the job. */
export async function sharePubLink(pub: { id: string; name: string; priceGbp: number | null }): Promise<string | null> {
  const url = new URL(`/pubs/${encodeURIComponent(pub.id)}`, PRODUCTION_SITE_ORIGIN).href;
  const outcome = await shareNightObject({
    title: pub.name, url, surface: "venue",
    text: buildVenueShareText({ name: pub.name, cheapestPintGbp: pub.priceGbp }),
  });
  if (outcome !== "failed") return null;
  try {
    await navigator.clipboard.writeText(url);
    recordShare("venue", "copy");
    return "Pub link copied.";
  } catch {
    return "Couldn’t share the link. Try again.";
  }
}

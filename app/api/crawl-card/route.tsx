import { guideCard } from "@/lib/guideCard.server";
import { ogCardRateLimitedResponse } from "@/lib/ogCardRateLimit";
import { clampOgInt, clampOgText } from "@/lib/ogCardText";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const limited = await ogCardRateLimitedResponse(request, "og-crawl-card");
  if (limited) return limited;

  const params = new URL(request.url).searchParams;
  return guideCard({
    kind: "crawl",
    title: clampOgText(params.get("title"), 64, "A London crawl"),
    tag: clampOgText(params.get("tag"), 28, "A London pub crawl"),
    stops: clampOgInt(params.get("stops"), 0, 12, 0),
  });
}

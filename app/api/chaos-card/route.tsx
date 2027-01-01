import { resolveChaosCardParams } from "@/lib/chaosCardParams";
import { guideCard } from "@/lib/guideCard.server";
import { ogCardRateLimitedResponse } from "@/lib/ogCardRateLimit";
import { clampOgText } from "@/lib/ogCardText";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const limited = await ogCardRateLimitedResponse(request, "og-chaos-card");
  if (limited) return limited;

  const params = new URL(request.url).searchParams;
  const title = clampOgText(params.get("title"), 64, "A London crawl");
  return guideCard({ kind: "chaos", title, ...resolveChaosCardParams(params) });
}

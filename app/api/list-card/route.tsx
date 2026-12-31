import { guideCard } from "@/lib/guideCard.server";
import { ogCardRateLimitedResponse } from "@/lib/ogCardRateLimit";
import { clampOgInt, clampOgText } from "@/lib/ogCardText";
import { formatSavedVenueCount } from "@/lib/savedListPresentation";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const limited = await ogCardRateLimitedResponse(request, "og-list-card");
  if (limited) return limited;

  const params = new URL(request.url).searchParams;
  const owner = clampOgText(params.get("owner"), 32, "pubmaxxer");
  const list = clampOgText(params.get("list"), 54, "London saved list");
  const venues = clampOgInt(params.get("venues") ?? params.get("pubs"), 0, 999, 0);
  const followers = params.get("followers");
  const count = clampOgInt(followers, 0, 999, 0);
  return guideCard({
    kind: "list",
    title: `@${owner}'s ${list}`,
    venueLabel: formatSavedVenueCount(venues),
    followerLabel: followers === "unavailable" ? "Followers unavailable" : `${count} follower${count === 1 ? "" : "s"}`,
  });
}

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { shortlistCandidates, shortlistFilters } from "@/lib/planShortlistCandidates.server";

import { matchFixtures } from "@/lib/sport/matchDay.server";

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  try {
    if (params.has("fixtures")) return jsonNoStore({ fixtures: await matchFixtures() });
    const filters = shortlistFilters(params);
    if (!filters) return publicApiError("Choose a London area and valid filters.", "INVALID_REQUEST", 400);
    return jsonNoStore({ options: await shortlistCandidates(filters) });
  } catch {
    return publicApiError("Could not check the listings. Try again.", "UNAVAILABLE", 503);
  }
}
